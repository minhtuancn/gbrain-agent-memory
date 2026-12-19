import {createHash} from 'node:crypto';
import {resolveProject} from './project-resolver.mjs';
import {authorize,checkpointDecision} from './memory-policy.mjs';

const START='<!-- gbrain-agent-memory:checkpoint:v1 -->';
const END='<!-- /gbrain-agent-memory:checkpoint:v1 -->';
const SLUG='current-checkpoint';
const statuses=new Set(['PASS','FAIL','BLOCKED','NOT VERIFIED']);
const kinds=new Set(['test','ci','review','runtime','artifact','git','audit','manual']);
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const blocked=reason=>({status:'BLOCKED',reason});
const safeText=(v,max)=>typeof v==='string'&&v.length>0&&v.length<=max&&v===v.trim()&&!/[\x00-\x1f\x7f]/.test(v)&&!v.includes(START)&&!v.includes(END)&&!/(?:ghp_|github_pat_|sk-[A-Za-z0-9]{20,}|BEGIN (?:RSA |OPENSSH )?PRIVATE KEY|Bearer\s+[A-Za-z0-9._-]{12,})/i.test(v);
function normalizeDraft(d){
 if(!d||!safeText(d.repository,240)||!safeText(d.project,100)||!safeText(d.source,100)||!safeText(d.branch,200)||!/^[a-f0-9]{40}$|^[a-f0-9]{64}$/.test(d.commit??'')||!statuses.has(d.status)||!safeText(d.nextAction,400)||!safeText(d.rollback,400)||!Array.isArray(d.evidence)||!d.evidence.length||d.evidence.length>30)throw new Error('INVALID_DRAFT');
 const date=d.date;
 if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)throw new Error('INVALID_DRAFT');
 const evidence=d.evidence.map(e=>{
  if(!e||!kinds.has(e.kind)||!statuses.has(e.status)||!safeText(e.ref,200)||!/^[A-Za-z0-9_.:/#@-]+$/.test(e.ref))throw new Error('INVALID_DRAFT');
  return {kind:e.kind,ref:e.ref,status:e.status};
 });
 if(d.status==='PASS'&&evidence.some(e=>e.status!=='PASS'))throw new Error('INVALID_DRAFT');
 const byKey=new Map();
 for(const e of evidence){
  const key=e.kind+'\0'+e.ref;
  if(byKey.has(key)&&byKey.get(key).status!==e.status)throw new Error('INVALID_DRAFT');
  byKey.set(key,e);
 }
 const ordered=[...byKey.values()].sort((a,b)=>{const x=a.kind+'\0'+a.ref,y=b.kind+'\0'+b.ref;return x<y?-1:x>y?1:0;});
 return {repository:d.repository,project:d.project,source:d.source,branch:d.branch,commit:d.commit,status:d.status,evidence:ordered,nextAction:d.nextAction,rollback:d.rollback,date};
}
function semanticHash(record){const {date,...semantic}=record;return hash(semantic);}
export function renderManagedCheckpoint(draft){
 const record=normalizeDraft(draft);
 const payload={version:1,semanticHash:semanticHash(record),record};
 // Escape angle brackets inside JSON to prevent marker or HTML injection.
 const json=JSON.stringify(payload,null,2).replace(/</g,'\\u003c').replace(/>/g,'\\u003e');
 return START+'\n\x60\x60\x60json\n'+json+'\n\x60\x60\x60\n'+END;
}
function inspectBlock(content){
 if(typeof content!=='string'||content.length>262144)throw new Error('PAGE_CONTENT_INVALID');
 const start=content.indexOf(START),end=content.indexOf(END);
 if(start===-1&&end===-1)throw new Error('MANAGED_BLOCK_MISSING');
 if(start<0||end<=start||start!==content.lastIndexOf(START)||end!==content.lastIndexOf(END))throw new Error('MANAGED_BLOCK_INVALID');
 const old=content.slice(start,end+END.length);
 const prefix=START+'\n\x60\x60\x60json\n',suffix='\n\x60\x60\x60\n'+END;
 if(!old.startsWith(prefix)||!old.endsWith(suffix))throw new Error('MANAGED_BLOCK_INVALID');
 let parsed,record;
 try{parsed=JSON.parse(old.slice(prefix.length,-suffix.length));record=normalizeDraft(parsed.record);}catch{throw new Error('MANAGED_BLOCK_INVALID');}
 if(parsed.version!==1||parsed.semanticHash!==semanticHash(record))throw new Error('MANAGED_BLOCK_INVALID');
 return {old,record,semanticHash:parsed.semanticHash};
}
export function checkpointGrantAllowed(target,grant){
 return Boolean(target&&Array.isArray(grant?.scopes)&&grant.scopes.includes('read')&&grant.scopes.includes('write')&&Array.isArray(grant.read_sources)&&Array.isArray(grant.available_operations)&&grant.available_operations.includes('get_page')&&grant.available_operations.includes('edit_page')&&authorize({...target,readSources:grant.read_sources},'read')==='PASS'&&authorize({...target,writeSource:grant.write_source},'write')==='PASS');
}
// Pure plan: never invokes MCP or writes anything. Existing unmanaged pages are not modified.
export function planCheckpoint({repository,mappings,grant,page,expectedRevision,draft}){
 const target=resolveProject(repository,mappings);
 if(!target)return blocked('PROJECT_UNRESOLVED');
 if(!checkpointGrantAllowed(target,grant))return blocked('SOURCE_DENIED');
 if(page?.missing===true)return blocked('PAGE_MISSING');
 if(page?.quoted===true)return blocked('PAGE_QUOTED');
 if(!page||page.deleted_at||page.source_id!==target.source||page.slug!==SLUG)return blocked('PAGE_MISMATCH');
 if(typeof expectedRevision!=='string'||!expectedRevision||expectedRevision!==page.revision)return blocked('REVISION_CONFLICT');
 let record,prior;
 try{record=normalizeDraft(draft);}catch{return blocked('INVALID_DRAFT');}
 if(record.repository!==repository||record.project!==target.project||record.source!==target.source)return blocked('DRAFT_MISMATCH');
 try{prior=inspectBlock(page.content);}catch(e){return blocked(e.message);}
 if(prior.record.repository!==repository||prior.record.project!==target.project||prior.record.source!==target.source)return blocked('CHECKPOINT_MISMATCH');
 const nextHash=semanticHash(record);
 const status=checkpointDecision({authorized:'PASS',previousHash:prior.semanticHash,nextHash,expectedRevision,actualRevision:page.revision});
 if(status==='UNCHANGED')return {status,semanticHash:nextHash};
 if(status!=='READY')return blocked('REVISION_CONFLICT');
 return {status:'READY',semanticHash:nextHash,operation:{name:'edit_page',arguments:{
  source_id:target.source,slug:SLUG,expected_revision:expectedRevision,
  request_id:'checkpoint-'+hash([target.source,SLUG,expectedRevision,nextHash]),
  edits:[{old_text:prior.old,new_text:renderManagedCheckpoint(record)}]
 }}};
}

// Read back a managed block; throws on anything that is not exactly one valid block.
export function readManagedCheckpoint(content){const {record,semanticHash}=inspectBlock(content);return {record,semanticHash};}
// Pure plan to create the first managed checkpoint on a source that has no current-checkpoint page.
// Never used for an existing page: those keep the revision-guarded edit path.
export function planCheckpointInit({repository,mappings,grant,page,draft}){
 const target=resolveProject(repository,mappings);
 if(!target)return blocked('PROJECT_UNRESOLVED');
 if(!checkpointGrantAllowed(target,grant)||!grant.available_operations.includes('put_page'))return blocked('SOURCE_DENIED');
 if(page?.quoted===true)return blocked('PAGE_QUOTED');
 if(page?.missing!==true)return blocked('PAGE_EXISTS');
 let record;
 try{record=normalizeDraft(draft);}catch{return blocked('INVALID_DRAFT');}
 if(record.repository!==repository||record.project!==target.project||record.source!==target.source)return blocked('DRAFT_MISMATCH');
 const nextHash=semanticHash(record);
 return {status:'READY',semanticHash:nextHash,operation:{name:'put_page',arguments:{
  source_id:target.source,slug:SLUG,content:renderManagedCheckpoint(record)+'\n',
  request_id:'checkpoint-init-'+hash([target.source,SLUG,nextHash])
 }}};
}
