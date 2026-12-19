// Adapt an already connected MCP SDK client. Authentication and connection ownership stay with the caller.
// Writes stay denied unless the caller opts in: allowWrite for edit_page, allowCreate for put_page.
export function createMcpTransport(client,{prefix='',allowWrite=false,allowCreate=false}={}) {
 if(typeof client?.callTool!=='function') throw new TypeError('MCP client required');
 return async(name,args,{signal}={})=>{
  if(!(['whoami','get_page'].includes(name)||(allowWrite===true&&name==='edit_page')||(allowCreate===true&&name==='put_page'))) throw new Error('Operation denied');
  const result=await client.callTool({name:prefix+name,arguments:args},undefined,{signal});
  if(!result || result.isError) throw toolError(result);
  if(result.structuredContent && typeof result.structuredContent==='object') return result.structuredContent;
  const blocks=result.content;
  // GBrain may append advisory "[gbrain notice ...]" text blocks after the JSON payload; nothing else is accepted.
  if(!Array.isArray(blocks)||blocks.length<1||blocks.length>4||!blocks.every(b=>b?.type==='text'&&typeof b.text==='string'&&b.text.length<=262144)||!blocks.slice(1).every(b=>b.text.startsWith('[gbrain notice '))) throw new Error('Invalid MCP response');
  const data=JSON.parse(blocks[0].text);
  if(!data||typeof data!=='object'||Array.isArray(data)) throw new Error('Invalid MCP payload');
  return data;
 };
}
// Surface only a short machine error code (e.g. page_not_found), never the message body.
function toolError(result){
 const e=new Error('MCP tool failed');
 try{
  const text=result?.content?.[0]?.text;
  const code=typeof text==='string'&&text.length<=65536?JSON.parse(text)?.code:undefined;
  if(typeof code==='string'&&/^[a-z_]{1,64}$/.test(code))e.code=code;
 }catch{}
 return e;
}
