import assert from 'node:assert/strict';
import {connectHttp} from '../core/http-client.mjs';
for(const url of ['http://example.org/mcp','https://user:password@example.org/mcp','https://example.org/mcp?token=example','https://example.org/mcp#fragment']) await assert.rejects(()=>connectHttp({url}),/Invalid MCP endpoint/);
console.log('4/4 HTTP endpoint validation PASS');

for(const accessToken of ['', 'invalid token', 42]) await assert.rejects(()=>connectHttp({url:'https://example.org/mcp',accessToken}),/Invalid MCP authorization/);
await assert.rejects(()=>connectHttp({url:'https://example.org/mcp',accessToken:'fixture',authProvider:{}}),/Invalid MCP authorization/);
