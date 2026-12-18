import assert from 'node:assert/strict';
import {checkpointSession} from '../core/checkpoint-session.mjs';
import {renderManagedCheckpoint} from '../core/checkpoint-plan.mjs';
const repository='example.org/team/project',source='fixture-project';
const mappings=[{repository,project:source,source}];
const draft={repository,project:source,source,branch:'feat/fixture',commit:'a'.repeat(40),date:'2026-01-01',status:'PASS',evidence:[{kind:'test',ref:'test-1',status:'PASS'}],nextAction:'Review next milestone',rollback:'Keep previous commit'};
const next={...draft,commit:'b'.repeat(40)};
const grant={scopes:['read','write'],read_sources:[source],write_source:source,available_operations:['get_page','edit_page']};
function fixture(mode='ok'){
 let page={source_id:source,slug:'current-checkpoint',revision:'r1',content:'Before\n'+renderManagedCheckpoint(draft)+'\nAfter'},writes=0,reads=0;
 const client={
  whoami:async()=>grant,
  getPage:async args=>{assert.equal(args.source_id,source);assert.equal(args.include_content,true);reads++;if(mode==='readback-fail'&&reads===2)throw Error('fixture');return {...page};},
  editPage:async args=>{
   writes++;
   assert.equal(args.expected_revision,'r1');
   if(mode==='race'){page={...page,revision:'r2',content:page.content+'\nOther agent'};return {status:'revision_conflict'};}
   if(mode==='pending')return {status:'write_pending'};
   if(mode==='write-unknown')throw Error('fixture');
   if(mode==='readback-mismatch'){page={...page,revision:'r2',content:'Unrelated change'};return {status:'updated'};}
   // Apply the edit literally, as a correct server does.
   const {old_text,new_text}=args.edits[0],at=page.content.indexOf(old_text);
   page={...page,revision:'r2',content:page.content.slice(0,at)+new_text+page.content.slice(at+old_text.length)};
   return {status:'updated'};
  }
 };
 return {client,counts:()=>({writes,reads}),get:()=>page};
}
const input={repository,mappings,expectedRevision:'r1',draft:next};
{
 const f=fixture();
 assert.equal((await checkpointSession({...input,client:f.client})).status,'READY');assert.equal(f.counts().writes,0);
 const result=await checkpointSession({...input,client:f.client,execute:true});
 assert.equal(result.status,'PASS');assert.equal(result.revision,'r2');
 assert.ok(f.get().content.startsWith('Before\n'));assert.ok(f.get().content.endsWith('\nAfter'));
 assert.equal((await checkpointSession({...input,expectedRevision:'r2',client:f.client,execute:true})).status,'UNCHANGED');
 assert.equal(f.counts().writes,1);
}
{
 // Replacement patterns in checkpoint text must survive as literal text.
 const f=fixture(),literal={...next,nextAction:"Check shell $$ and $& and $' and $` expansion"};
 const result=await checkpointSession({...input,draft:literal,client:f.client,execute:true});
 assert.equal(result.status,'PASS');assert.ok(f.get().content.includes("$$ and $& and $' and $`"));
}
for(const [mode,status,reason] of [
 ['race','BLOCKED','REVISION_CONFLICT'],
 ['pending','BLOCKED','WRITE_PENDING'],
 ['write-unknown','NOT VERIFIED','WRITE_OUTCOME_UNKNOWN'],
 ['readback-fail','NOT VERIFIED','READBACK_FAILED'],
 ['readback-mismatch','NOT VERIFIED','READBACK_MISMATCH']
]){
 const f=fixture(mode);const result=await checkpointSession({...input,client:f.client,execute:true});
 assert.equal(result.status,status);assert.equal(result.reason,reason);assert.equal(f.counts().writes,1);
}
{
 let reads=0,writes=0;
 const client={whoami:async()=>({...grant,write_source:'default'}),getPage:async()=>{reads++;},editPage:async()=>{writes++;}};
 assert.deepEqual(await checkpointSession({...input,client,execute:true}),{status:'BLOCKED',reason:'SOURCE_DENIED'});
 assert.equal(reads,0);assert.equal(writes,0);
}
console.log('Checkpoint session: opt-in only, conflict, pending, uncertain write and exact readback PASS');
