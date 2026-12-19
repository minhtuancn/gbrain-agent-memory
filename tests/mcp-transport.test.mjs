import assert from 'node:assert/strict';
import {createMcpTransport} from '../core/mcp-transport.mjs';
const signal=new AbortController().signal;
const transport=createMcpTransport({callTool:async(req,_schema,opts)=>{assert.equal(req.name,'gbrain_whoami');assert.equal(opts.signal,signal);return {content:[{type:'text',text:'{"ok":true}'}]};}},{prefix:'gbrain_'});
assert.deepEqual(await transport('whoami',{}, {signal}),{ok:true});
await assert.rejects(()=>transport('put_page',{}));
for(const response of [{isError:true},{content:[]},{content:[{type:'text',text:'null'}]},{content:[{type:'text',text:'invalid'}]}]) await assert.rejects(()=>createMcpTransport({callTool:async()=>response})('whoami',{}));
assert.deepEqual(await createMcpTransport({callTool:async()=>({structuredContent:{ok:true}})})('whoami',{}),{ok:true});
// A trailing GBrain notice block is advisory and ignored; any other extra block is refused.
assert.deepEqual(await createMcpTransport({callTool:async()=>({content:[{type:'text',text:'{"ok":true}'},{type:'text',text:'[gbrain notice grant_blocked_operations] ...'}]})})('whoami',{}),{ok:true});
for(const extra of [{type:'text',text:'{"ok":false}'},{type:'image',data:'x'},{type:'text',text:'notice'}]) await assert.rejects(()=>createMcpTransport({callTool:async()=>({content:[{type:'text',text:'{"ok":true}'},extra]})})('whoami',{}));
await assert.rejects(()=>createMcpTransport({callTool:async()=>({content:[{type:'text',text:'[gbrain notice x]'},{type:'text',text:'{"ok":true}'}]})})('whoami',{}));
console.log('12/12 MCP transport fixtures PASS');
