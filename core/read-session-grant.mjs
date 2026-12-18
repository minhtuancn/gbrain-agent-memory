import {createMcpTransport} from './mcp-transport.mjs';
import {normalizeGrant} from './gbrain-response.mjs';
export class GrantCheckError extends Error {
 constructor(code){super(code);this.name='GrantCheckError';this.code=code;}
}
// MCP proxies may expose unprefixed or server-prefixed tool names. Only accept an unambiguous pair.
export async function checkReadSessionGrant(client){
 let listing;
 try{listing=await client.listTools({}, {signal:AbortSignal.timeout(5000)});}catch{throw new GrantCheckError('MCP_LIST_TOOLS_FAILED');}
 const names=new Set((listing?.tools??[]).map(t=>t.name));
 const prefixes=['','gbrain_','gbrain__','gbrain-'].filter(p=>names.has(p+'whoami')&&names.has(p+'get_page'));
 if(prefixes.length!==1)throw new GrantCheckError('MCP_TOOL_NAMESPACE_UNSUPPORTED');
 let raw;
 try{raw=await createMcpTransport(client,{prefix:prefixes[0]})('whoami',{},{signal:AbortSignal.timeout(5000)});}catch{throw new GrantCheckError('MCP_WHOAMI_FAILED');}
 if(!Array.isArray(raw.scopes)||raw.scopes.length!==1||raw.scopes[0]!=='read')throw new GrantCheckError('GRANT_NOT_READ_ONLY');
 const grant=normalizeGrant(raw);
 if(!grant.readSources.length)throw new GrantCheckError('GRANT_NO_READ_SOURCE');
 return {count:grant.readSources.length,prefix:prefixes[0]};
}
