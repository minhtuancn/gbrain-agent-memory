import assert from 'node:assert/strict';
import {checkReadSessionGrant} from '../core/read-session-grant.mjs';
const good={scopes:['read'],read_sources:['fixture-source'],available_operations:['get_page']};
function fixture(prefix='',raw=good,extra=[]){
 return {listTools:async()=>({tools:[{name:prefix+'whoami'},{name:prefix+'get_page'},...extra.map(name=>({name}))]}),callTool:async r=>{assert.equal(r.name,prefix+'whoami');return {structuredContent:raw};}};
}
for(const prefix of ['','gbrain_','gbrain__','gbrain-'])assert.deepEqual(await checkReadSessionGrant(fixture(prefix)),{count:1,prefix});
await assert.rejects(()=>checkReadSessionGrant(fixture('',{...good,scopes:['read','write']})),/GRANT_NOT_READ_ONLY/);
await assert.rejects(()=>checkReadSessionGrant(fixture('',{...good,read_sources:[]})),/GRANT_NO_READ_SOURCE/);
await assert.rejects(()=>checkReadSessionGrant(fixture('',good,['gbrain_whoami','gbrain_get_page'])),/NAMESPACE_UNSUPPORTED/);
await assert.rejects(()=>checkReadSessionGrant(fixture('other_')),/NAMESPACE_UNSUPPORTED/);
console.log('Read grant namespace and fail-closed diagnostics PASS');
