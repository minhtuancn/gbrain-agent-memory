import {normalizeGrant,normalizePage} from './gbrain-response.mjs';
// The caller supplies an authenticated MCP transport; no credentials are handled here.
export function createGbrainClient(callTool) {
 return {
  whoami:async({signal})=>normalizeGrant(await callTool('whoami',{}, {signal})),
  getPage:async({source_id,slug,signal})=>normalizePage(await callTool('get_page',{source_id,slug},{signal}))
 };
}
