import assert from 'node:assert/strict';
import {createGbrainClient} from '../core/gbrain-client.mjs';
import {autoRecall} from '../core/auto-recall.mjs';
const calls=[];
const client=createGbrainClient(async(name,args,options)=>{calls.push({name,args});assert.ok(options.signal);return name==='whoami'?{read_sources:['project-a'],scopes:['read'],available_operations:['get_page']}:{source_id:args.source_id,slug:args.slug,compiled_truth:'Example'};});
const result=await autoRecall({repository:'example/a',mappings:[{repository:'example/a',project:'project-a',source:'project-a'}],client});
assert.deepEqual(result,{status:'PASS',source:'project-a',untrustedMemory:'Example'});
assert.deepEqual(calls,[{name:'whoami',args:{}},{name:'get_page',args:{source_id:'project-a',slug:'current-checkpoint'}}]);
console.log('Pipeline integration fixture PASS');
