import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {Server} from '@modelcontextprotocol/sdk/server/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {CallToolRequestSchema} from '@modelcontextprotocol/sdk/types.js';
import {createMcpTransport} from '../core/mcp-transport.mjs';
import {createGbrainClient} from '../core/gbrain-client.mjs';
import {autoRecall} from '../core/auto-recall.mjs';
const server=new Server({name:'fixture',version:'1.0.0'},{capabilities:{tools:{}}});
const client=new Client({name:'recall-test',version:'1.0.0'});
server.setRequestHandler(CallToolRequestSchema,async({params})=>({content:[{type:'text',text:JSON.stringify(params.name==='whoami'?{read_sources:['project-a'],scopes:['read'],available_operations:['get_page']}:{source_id:params.arguments.source_id,slug:params.arguments.slug,compiled_truth:'Synthetic checkpoint'})}]}));
const [a,b]=InMemoryTransport.createLinkedPair();
try {await server.connect(b);await client.connect(a);const result=await autoRecall({repository:'example.org/team/a',mappings:[{repository:'example.org/team/a',project:'project-a',source:'project-a'}],client:createGbrainClient(createMcpTransport(client))});assert.equal(result.status,'PASS');assert.equal(result.untrustedMemory,'Synthetic checkpoint');console.log('Real SDK protocol roundtrip PASS (in-memory fixture)');}finally{await client.close();await server.close();}
