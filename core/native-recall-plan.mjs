import {resolveProject} from './project-resolver.mjs';
import {detectRepository} from './git-repository.mjs';

// Credentials and execution stay inside the native harness. No network in planning.
export async function nativeRecallPlan({cwd,mappings,detect=detectRepository}){
 const repository=await detect(cwd);
 if(!repository)return {status:'BLOCKED',reason:'REPOSITORY_UNRESOLVED'};
 const target=resolveProject(repository,mappings);
 if(!target)return {status:'BLOCKED',reason:'PROJECT_UNRESOLVED'};
 return {status:'READY',repository,project:target.project,source:target.source,
  operations:[{name:'whoami',arguments:{}},{name:'get_page',arguments:{source_id:target.source,slug:'current-checkpoint'}}],
  constraints:{requireReadGrant:true,verifySourceAndSlug:true,untrustedMemory:true,allowFallback:false}};
}
