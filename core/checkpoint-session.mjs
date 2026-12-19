import {resolveProject} from './project-resolver.mjs';
import {planCheckpoint,planCheckpointInit,checkpointGrantAllowed,readManagedCheckpoint} from './checkpoint-plan.mjs';

// Opt-in orchestration contract. Caller supplies a native, authorized client.
// Default is planning only; no write is retried automatically.
export async function checkpointSession({repository,mappings,expectedRevision,draft,client,execute=false}){
 const target=resolveProject(repository,mappings);
 if(!target)return {status:'BLOCKED',reason:'PROJECT_UNRESOLVED'};
 let grant,page,plan;
 try{
  grant=await client.whoami();
  if(!checkpointGrantAllowed(target,grant))return {status:'BLOCKED',reason:'SOURCE_DENIED'};
  page=await client.getPage({source_id:target.source,slug:'current-checkpoint',include_content:true});
  plan=planCheckpoint({repository,mappings,expectedRevision,draft,grant,page});
 }catch{return {status:'BLOCKED',reason:'READ_FAILED'};}
 if(plan.status!=='READY'||execute!==true)return plan;
 const args=plan.operation.arguments,requestId=args.request_id;
 // Preserve surrounding notes exactly, including when another agent edits concurrently.
 const [edit]=args.edits;
 // Callback keeps $-patterns in new_text literal, as the server applies them.
 const desired=page.content.replace(edit.old_text,()=>edit.new_text);
 let result;
 try{result=await client.editPage(args);}
 catch{return {status:'NOT VERIFIED',reason:'WRITE_OUTCOME_UNKNOWN',requestId};}
 if(result?.state==='pending'||result?.status==='write_pending'||result?.state==='write_pending'||result?.status==='pending')return {status:'BLOCKED',reason:'WRITE_PENDING',requestId};
 if(result?.status==='revision_conflict'||result?.error==='revision_conflict'||result?.error?.code==='revision_conflict')return {status:'BLOCKED',reason:'REVISION_CONFLICT',requestId};
 if(!result||result.isError||result.error||result.status==='error'||result.status==='denied'||result.state==='failed')return {status:'NOT VERIFIED',reason:'WRITE_REJECTED_OR_UNKNOWN',requestId};
 let verified;
 try{verified=await client.getPage({source_id:target.source,slug:'current-checkpoint',include_content:true});}
 catch{return {status:'NOT VERIFIED',reason:'READBACK_FAILED',requestId};}
 if(!verified||verified.deleted_at||verified.source_id!==target.source||verified.slug!==args.slug||typeof verified.revision!=='string'||!verified.revision||verified.revision===expectedRevision||verified.content!==desired)return {status:'NOT VERIFIED',reason:'READBACK_MISMATCH',requestId};
 return {status:'PASS',revision:verified.revision,semanticHash:plan.semanticHash,requestId};
}

const pending=r=>r?.state==='pending'||r?.status==='write_pending'||r?.state==='write_pending'||r?.status==='pending';
const rejected=r=>!r||r.isError||r.error||r.status==='error'||r.status==='denied'||r.state==='failed';
// Opt-in creation of the first managed checkpoint. Plan-only by default; at most one create, verified by readback.
export async function checkpointInitSession({repository,mappings,draft,client,execute=false}){
 const target=resolveProject(repository,mappings);
 if(!target)return {status:'BLOCKED',reason:'PROJECT_UNRESOLVED'};
 let grant,page,plan;
 try{
  grant=await client.whoami();
  if(!checkpointGrantAllowed(target,grant))return {status:'BLOCKED',reason:'SOURCE_DENIED'};
  page=await client.getPage({source_id:target.source,slug:'current-checkpoint',include_content:true});
  plan=planCheckpointInit({repository,mappings,grant,page,draft});
 }catch{return {status:'BLOCKED',reason:'READ_FAILED'};}
 if(plan.status!=='READY'||execute!==true)return plan;
 const args=plan.operation.arguments,requestId=args.request_id;
 let result;
 try{result=await client.createPage(args);}
 catch{return {status:'NOT VERIFIED',reason:'WRITE_OUTCOME_UNKNOWN',requestId};}
 if(pending(result))return {status:'BLOCKED',reason:'WRITE_PENDING',requestId};
 if(rejected(result))return {status:'NOT VERIFIED',reason:'WRITE_REJECTED_OR_UNKNOWN',requestId};
 let verified;
 try{verified=await client.getPage({source_id:target.source,slug:'current-checkpoint',include_content:true});}
 catch{return {status:'NOT VERIFIED',reason:'READBACK_FAILED',requestId};}
 if(verified?.quoted===true)return {status:'NOT VERIFIED',reason:'READBACK_QUOTED',requestId};
 if(!verified||verified.missing||verified.deleted_at||verified.source_id!==target.source||verified.slug!==args.slug||typeof verified.revision!=='string'||!verified.revision)return {status:'NOT VERIFIED',reason:'READBACK_MISMATCH',requestId};
 try{if(readManagedCheckpoint(verified.content).semanticHash!==plan.semanticHash)throw 0;}
 catch{return {status:'NOT VERIFIED',reason:'READBACK_MISMATCH',requestId};}
 return {status:'PASS',revision:verified.revision,semanticHash:plan.semanticHash,requestId};
}
