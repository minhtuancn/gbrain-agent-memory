import {resolveProject} from './project-resolver.mjs';
import {authorize} from './memory-policy.mjs';
export async function autoRecall({repository,mappings,client,timeoutMs=5000}) {
 const target=resolveProject(repository,mappings);
 if (!target) return {status:'BLOCKED',reason:'PROJECT_UNRESOLVED'};
 const controller=new AbortController();
 let timer;
 try {
  const work=async()=>{
   const grant=await client.whoami({signal:controller.signal});
   if(controller.signal.aborted) return {status:'BLOCKED',reason:'TIMEOUT'};
   if (!Array.isArray(grant?.readSources) || authorize({...target,readSources:grant.readSources},'read')!=='PASS') return {status:'BLOCKED',reason:'SOURCE_DENIED'};
   const page=await client.getPage({source_id:target.source,slug:'current-checkpoint',signal:controller.signal});
   if(page?.source_id!==target.source || page?.slug!=='current-checkpoint' || typeof page.content!=='string') return {status:'BLOCKED',reason:'INVALID_CHECKPOINT'};
   return {status:'PASS',source:target.source,untrustedMemory:page.content};
  };
  return await Promise.race([new Promise(resolve=>{timer=setTimeout(()=>{controller.abort();resolve({status:'BLOCKED',reason:'TIMEOUT'});},Math.min(30000,Math.max(1,Number.isFinite(timeoutMs)?timeoutMs:5000)));}),work()]);
 } catch {return {status:'BLOCKED',reason:'MCP_ERROR'};} finally {clearTimeout(timer);}
}
