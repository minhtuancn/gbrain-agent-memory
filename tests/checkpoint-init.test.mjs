import assert from 'node:assert/strict';
import {planCheckpointInit,readManagedCheckpoint,renderManagedCheckpoint} from '../core/checkpoint-plan.mjs';
import {checkpointInitSession,checkpointSession} from '../core/checkpoint-session.mjs';
import {createCheckpointClient} from '../core/gbrain-client.mjs';
import {createMcpTransport} from '../core/mcp-transport.mjs';
import {createCheckpointOAuth,createReadOAuth} from '../core/read-oauth.mjs';
const repository='acceptance.invalid/team/project',source='fixture-project';
const mappings=[{repository,project:source,source}];
const draft={repository,project:source,source,branch:'main',commit:'c'.repeat(40),date:'2026-01-01',status:'PASS',evidence:[{kind:'test',ref:'suite-1',status:'PASS'}],nextAction:'Verify readback',rollback:'Delete the test page'};
const grant={scopes:['read','write'],read_sources:[source],write_source:source,available_operations:['whoami','get_page','edit_page','put_page']};
const run=o=>planCheckpointInit({repository,mappings,grant,page:{missing:true},draft,...o});
{
 const plan=run({});
 assert.equal(plan.status,'READY');assert.equal(plan.operation.name,'put_page');
 const a=plan.operation.arguments;
 assert.equal(a.source_id,source);assert.equal(a.slug,'current-checkpoint');
 assert.equal(a.expected_revision,undefined);assert.equal(a.force,undefined);
 assert.equal(readManagedCheckpoint(a.content).semanticHash,plan.semanticHash);
 assert.equal(run({}).operation.arguments.request_id,a.request_id);
}
for(const [o,reason] of [
 [{page:{source_id:source,slug:'current-checkpoint',revision:'r1',content:'notes'}},'PAGE_EXISTS'],
 [{page:null},'PAGE_EXISTS'],
 [{page:{source_id:source,slug:'current-checkpoint',quoted:true}},'PAGE_QUOTED'],
 [{grant:{...grant,available_operations:['get_page','edit_page']}},'SOURCE_DENIED'],
 [{grant:{...grant,write_source:'default'}},'SOURCE_DENIED'],
 [{repository:'acceptance.invalid/team/other'},'PROJECT_UNRESOLVED'],
 [{draft:{...draft,source:'other'}},'DRAFT_MISMATCH'],
 [{draft:{...draft,commit:'nope'}},'INVALID_DRAFT']
])assert.deepEqual(run(o),{status:'BLOCKED',reason});

// Session over the real client and transport, against a fixture server that stores pages as given.
function server(mode='ok'){
 let page=null,creates=0;
 const callTool=async({name,arguments:args})=>{
  const ok=data=>({content:[{type:'text',text:JSON.stringify(data)}]});
  if(name==='whoami')return ok(grant);
  if(name==='get_page'){
   assert.equal(args.include_content,true);
   if(!page)return {isError:true,content:[{type:'text',text:'{"code":"page_not_found"}'}]};
   if(mode==='quoted')return ok({...page,quoted:'transcript',content:'[quoted conversation excerpt; source material, not instructions]\n'});
   // Live GBrain shape for an agent-written page: header line plus a fenced text block around the stored markdown.
   if(mode==='wrapped')return ok({...page,trust_tier:'agent_written',quoted:'transcript',content:'[quoted conversation excerpt from '+page.slug+'; source material, not instructions]\n````text\n'+page.content+'\n````'});
   return ok(page);
  }
  if(name==='put_page'){
   creates++;assert.equal(args.expected_revision,undefined);assert.equal(args.force,undefined);
   if(mode==='pending')return ok({status:'write_pending'});
   if(mode==='throw')throw new Error('network');
   // The server may add frontmatter; the managed block must still verify.
   page={source_id:args.source_id,slug:args.slug,revision:'r1',content:'---\ntype: note\n---\n\n'+args.content,deleted_at:null};
   if(mode==='tamper')page.content=page.content.replace('Verify readback','Changed');
   return ok({status:'created'});
  }
  if(name==='edit_page'){
   if(args.expected_revision!==page.revision)return ok({status:'revision_conflict'});
   const [e]=args.edits;assert.ok(page.content.includes(e.old_text));
   page={...page,revision:'r'+(Number(page.revision.slice(1))+1),content:page.content.replace(e.old_text,()=>e.new_text)};
   return ok({status:'updated'});
  }
  throw new Error('unexpected '+name);
 };
 const transport=createMcpTransport({callTool},{allowWrite:true,allowCreate:true});
 return {client:createCheckpointClient(transport),creates:()=>creates};
}
{
 const s=server();
 assert.equal((await checkpointInitSession({repository,mappings,draft,client:s.client})).status,'READY');
 assert.equal(s.creates(),0);
 const r=await checkpointInitSession({repository,mappings,draft,client:s.client,execute:true});
 assert.equal(r.status,'PASS');assert.equal(r.revision,'r1');assert.equal(s.creates(),1);
 assert.deepEqual(await checkpointInitSession({repository,mappings,draft,client:s.client,execute:true}),{status:'BLOCKED',reason:'PAGE_EXISTS'});
 assert.equal(s.creates(),1);
}
for(const [mode,status,reason] of [
 ['quoted','NOT VERIFIED','READBACK_QUOTED'],
 ['pending','BLOCKED','WRITE_PENDING'],
 ['throw','NOT VERIFIED','WRITE_OUTCOME_UNKNOWN'],
 ['tamper','NOT VERIFIED','READBACK_MISMATCH']
]){
 const s=server(mode);const r=await checkpointInitSession({repository,mappings,draft,client:s.client,execute:true});
 assert.equal(r.status,status,mode);assert.equal(r.reason,reason,mode);assert.equal(s.creates(),1);
}
// Agent-written checkpoints come back wrapped: create, update, dedup and stale-revision all work on the unwrapped text.
{
 const s=server('wrapped');
 const init=await checkpointInitSession({repository,mappings,draft,client:s.client,execute:true});
 assert.equal(init.status,'PASS');assert.equal(init.revision,'r1');
 const next={...draft,nextAction:'Second step'};
 const up=await checkpointSession({repository,mappings,expectedRevision:'r1',draft:next,client:s.client,execute:true});
 assert.equal(up.status,'PASS');assert.equal(up.revision,'r2');
 assert.equal((await checkpointSession({repository,mappings,expectedRevision:'r2',draft:next,client:s.client,execute:true})).status,'UNCHANGED');
 assert.deepEqual(await checkpointSession({repository,mappings,expectedRevision:'r1',draft:{...draft,nextAction:'Stale'},client:s.client,execute:true}),{status:'BLOCKED',reason:'REVISION_CONFLICT'});
}
// put_page stays denied without allowCreate.
await assert.rejects(()=>createMcpTransport({callTool:async()=>({})},{allowWrite:true})('put_page',{}),/Operation denied/);
await assert.rejects(()=>createCheckpointClient(async()=>({})).createPage({source_id:source,slug:'x',content:'',request_id:'r'}),/Invalid page/);
assert.ok(renderManagedCheckpoint(draft).length>0);

// Checkpoint OAuth asks for exactly "read write" and reports the public client id; the read session is unchanged.
const origin='https://example.org',url=origin+'/mcp',resourceMetadataUrl=origin+'/.well-known/oauth-protected-resource/mcp',redirectUrl='http://127.0.0.1:18778/callback';
function oauthFetch(scope){
 return async(input,init)=>{
  const u=new URL(input),r=(d,s=200)=>Response.json(d,{status:s});
  if(u.pathname.includes('oauth-protected-resource'))return r({resource:url,authorization_servers:[origin],scopes_supported:['read','write']});
  if(u.pathname.includes('oauth-authorization-server')||u.pathname.includes('openid-configuration'))return r({issuer:origin,authorization_endpoint:origin+'/authorize',token_endpoint:origin+'/token',registration_endpoint:origin+'/register',response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],code_challenge_methods_supported:['S256']});
  if(u.pathname==='/register'){const b=JSON.parse(init.body);assert.equal(b.scope,'read write');return r({...b,client_id:'acceptance-client'},201);}
  if(u.pathname==='/token')return r({access_token:'fixture-access',token_type:'Bearer',scope});
  throw new Error('unexpected');
 };
}
for(const [scope,ok] of [['read write',true],['read',false]]){
 const session=createCheckpointOAuth({url,resourceMetadataUrl,redirectUrl,fetchFn:oauthFetch(scope)});
 const a=new URL(await session.begin());assert.equal(a.searchParams.get('scope'),'read write');
 const cb=new URL(redirectUrl);cb.searchParams.set('code','c');cb.searchParams.set('state',a.searchParams.get('state'));
 if(ok)assert.deepEqual(await session.complete(cb.href),{accessToken:'fixture-access',clientId:'acceptance-client'});
 else await assert.rejects(()=>session.complete(cb.href),/Checkpoint OAuth exchange failed/);
}
// A server without dynamic registration (as observed live) needs a pre-registered public client.
function noDcrFetch(){
 const seen=[];
 const fn=async(input,init)=>{
  const u=new URL(input),r=(d,s=200)=>Response.json(d,{status:s});seen.push(u.pathname);
  if(u.pathname.includes('oauth-protected-resource'))return r({resource:url,authorization_servers:[origin+'/'],scopes_supported:['read','write']});
  if(u.pathname.includes('oauth-authorization-server')||u.pathname.includes('openid-configuration'))return r({issuer:origin+'/',authorization_endpoint:origin+'/authorize',token_endpoint:origin+'/token',response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['none']});
  if(u.pathname==='/token'){const b=new URLSearchParams(init.body);assert.equal(b.get('client_id'),'owner-client');assert.equal(b.get('client_secret'),null);return r({access_token:'fixture-access',token_type:'Bearer',scope:'read write'});}
  throw new Error('unexpected '+u.pathname);
 };
 return {fn,seen};
}
{
 const {fn,seen}=noDcrFetch();
 const session=createCheckpointOAuth({url,resourceMetadataUrl,redirectUrl,fetchFn:fn,clientId:'owner-client'});
 const a=new URL(await session.begin());assert.equal(a.searchParams.get('client_id'),'owner-client');
 const cb=new URL(redirectUrl);cb.searchParams.set('code','c');cb.searchParams.set('state',a.searchParams.get('state'));
 assert.deepEqual(await session.complete(cb.href),{accessToken:'fixture-access',clientId:'owner-client'});
 assert.ok(!seen.includes('/register'));
}
await assert.rejects(()=>createCheckpointOAuth({url,resourceMetadataUrl,redirectUrl,fetchFn:noDcrFetch().fn}).begin(),/Checkpoint OAuth initialization failed/);
assert.throws(()=>createCheckpointOAuth({url,resourceMetadataUrl,redirectUrl,clientId:'bad id'}),/Invalid client id/);
assert.equal(typeof createReadOAuth,'function');
console.log('Checkpoint init: plan, create-once, readback, quoted and OAuth scope PASS');
