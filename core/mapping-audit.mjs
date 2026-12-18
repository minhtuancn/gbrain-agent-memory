import {resolveProject} from './project-resolver.mjs';
import {detectTrustedRepository} from './trusted-local-mapping.mjs';
export async function auditMappings({mappings,grant,detect=detectTrustedRepository}){
 if(!Array.isArray(mappings)||mappings.length>100)throw Error('Invalid mappings');
 const results=[];
 for(const m of mappings){
  const target=resolveProject(m.repository,mappings);
  if(!target||!Array.isArray(m.checkoutRoots)||!m.checkoutRoots.length){results.push({status:'BLOCKED',reason:'INVALID_MAPPING'});continue;}
  const read=Array.isArray(grant?.scopes)&&grant.scopes.includes('read')&&Array.isArray(grant.read_sources)&&grant.read_sources.includes(target.source)&&Array.isArray(grant.available_operations)&&grant.available_operations.includes('get_page');
  const write=read&&grant.scopes.includes('write')&&grant.write_source===target.source&&grant.available_operations.includes('edit_page');
  for(const root of m.checkoutRoots){
   let verified=false;try{verified=await detect(root,mappings)===m.repository;}catch{}
   results.push({project:target.project,checkout:verified?'PASS':'BLOCKED',read:read?'PASS':'BLOCKED',write:write?'PASS':'BLOCKED',status:verified&&read?'READY':'BLOCKED'});
  }
 }
 return results;
}
