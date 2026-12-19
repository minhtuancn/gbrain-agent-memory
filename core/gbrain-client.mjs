import {normalizeGrant,normalizePage,normalizeCheckpointGrant,normalizeCheckpointPage} from './gbrain-response.mjs';
// The caller supplies an authenticated MCP transport; no credentials are handled here.
export function createGbrainClient(callTool) {
 return {
  whoami:async({signal})=>normalizeGrant(await callTool('whoami',{}, {signal})),
  getPage:async({source_id,slug,signal})=>normalizePage(await callTool('get_page',{source_id,slug},{signal}))
 };
}
// Checkpoint client for checkpointSession. Needs a transport created with allowWrite:true for editPage.
export function createCheckpointClient(callTool) {
 return {
  whoami:async({signal}={})=>normalizeCheckpointGrant(await callTool('whoami',{},{signal})),
  getPage:async({source_id,slug,signal}={})=>{
   try{return normalizeCheckpointPage(await callTool('get_page',{source_id,slug,include_content:true},{signal}));}
   catch(e){if(e?.code==='page_not_found')return {missing:true};throw e;}
  },
  editPage:async({source_id,slug,expected_revision,request_id,edits},{signal}={})=>{
   if(typeof expected_revision!=='string'||!expected_revision||!Array.isArray(edits)||!edits.length||edits.length>50||!edits.every(e=>typeof e?.old_text==='string'&&e.old_text&&typeof e.new_text==='string'))throw new Error('Invalid edit');
   // Only the revision-guarded fields are forwarded; never force.
   return callTool('edit_page',{source_id,slug,expected_revision,request_id,edits:edits.map(({old_text,new_text})=>({old_text,new_text}))},{signal});
  },
  // Create only: no expected_revision and never force. Needs a transport created with allowCreate:true.
  createPage:async({source_id,slug,content,request_id},{signal}={})=>{
   if(typeof content!=='string'||!content||content.length>262144||typeof request_id!=='string'||!request_id)throw new Error('Invalid page');
   return callTool('put_page',{source_id,slug,content,request_id},{signal});
  }
 };
}
