import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {Server} from '@modelcontextprotocol/sdk/server/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {CallToolRequestSchema} from '@modelcontextprotocol/sdk/types.js';
import {createMcpTransport} from '../core/mcp-transport.mjs';
import {createGbrainClient} from '../core/gbrain-client.mjs';
import {autoRecall} from '../core/auto-recall.mjs';
const http=createServer(async(req,res)=>{
 const server=new Server({name:'fixture',version:'1'},{capabilities:{tools:{}}});
 const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
 server.setRequestHandler(CallToolRequestSchema,async({params})=>({content:[{type:'text',text:JSON.stringify(params.name==='whoami'?{read_sources:['project-a'],scopes:['read'],available_operations:['get_page']}:{source_id:params.arguments.source_id,slug:params.arguments.slug,compiled_truth:'Synthetic checkpoint'})}]}));
 res.on('close',()=>{void server.close();});
 try{await server.connect(transport);await transport.handleRequest(req,res);}catch{if(!res.headersSent)res.writeHead(500);res.end();}
});
await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve));
const client=new Client({name:'test',version:'1'});
try{const start=performance.now();await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${http.address().port}/mcp`)),{timeout:3000});const result=await autoRecall({repository:'example/a',mappings:[{repository:'example/a',project:'project-a',source:'project-a'}],client:createGbrainClient(createMcpTransport(client))});assert.equal(result.status,'PASS');assert.equal(result.untrustedMemory,'Synthetic checkpoint');console.log('Loopback HTTP MCP roundtrip PASS',Math.round(performance.now()-start),'ms');}finally{await client.close();http.closeAllConnections();await new Promise(resolve=>http.close(resolve));}
