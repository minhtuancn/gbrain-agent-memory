import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
export async function connectHttp({url,authProvider,accessToken,signal}) {
 const endpoint=new URL(url);
 if(endpoint.protocol!=='https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) throw new Error('Invalid MCP endpoint');
 if(accessToken!==undefined && (authProvider||typeof accessToken!=='string'||!accessToken||/[\s]/.test(accessToken))) throw new Error('Invalid MCP authorization');
 const client=new Client({name:'gbrain-agent-memory',version:'0.2.0-dev'});
 const transport=new StreamableHTTPClientTransport(endpoint,{authProvider,...(accessToken?{requestInit:{headers:{Authorization:'Bearer '+accessToken},redirect:'error'}}:{})});
 try {await client.connect(transport,{signal,timeout:5000});return client;} catch {await client.close().catch(()=>{});throw new Error('MCP connection failed');}
}
