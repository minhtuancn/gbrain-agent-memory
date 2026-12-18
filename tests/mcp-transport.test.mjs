import assert from 'node:assert/strict';
import {createMcpTransport} from '../core/mcp-transport.mjs';
const signal=new AbortController().signal;
const transport=createMcpTransport({callTool:async(req,_schema,opts)=>{assert.equal(req.name,'gbrain_whoami');assert.equal(opts.signal,signal);return {content:[{type:'text',text:'{"ok":true}'}]};}},{prefix:'gbrain_'});
assert.deepEqual(await transport('whoami',{}, {signal}),{ok:true});
await assert.rejects(()=>transport('put_page',{}));
for(const response of [{isError:true},{content:[]},{content:[{type:'text',text:'null'}]},{content:[{type:'text',text:'invalid'}]}]) await assert.rejects(()=>createMcpTransport({callTool:async()=>response})('whoami',{}));
assert.deepEqual(await createMcpTransport({callTool:async()=>({structuredContent:{ok:true}})})('whoami',{}),{ok:true});
console.log('7/7 MCP transport fixtures PASS');
