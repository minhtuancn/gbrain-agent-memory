// Adapt an already connected MCP SDK client. Authentication and connection ownership stay with the caller.
export function createMcpTransport(client,{prefix=''}={}) {
 if(typeof client?.callTool!=='function') throw new TypeError('MCP client required');
 return async(name,args,{signal}={})=>{
  if(!['whoami','get_page'].includes(name)) throw new Error('Operation denied');
  const result=await client.callTool({name:prefix+name,arguments:args},undefined,{signal});
  if(!result || result.isError) throw new Error('MCP tool failed');
  if(result.structuredContent && typeof result.structuredContent==='object') return result.structuredContent;
  const blocks=result.content;
  if(!Array.isArray(blocks)||blocks.length!==1||blocks[0].type!=='text'||typeof blocks[0].text!=='string'||blocks[0].text.length>262144) throw new Error('Invalid MCP response');
  const data=JSON.parse(blocks[0].text);
  if(!data||typeof data!=='object'||Array.isArray(data)) throw new Error('Invalid MCP payload');
  return data;
 };
}
