import assert from 'node:assert/strict';
import {planCheckpoint,renderManagedCheckpoint} from '../core/checkpoint-plan.mjs';
const repository='example.org/team/project',source='fixture-project',mapping={repository,project:source,source};
const draft={repository,project:source,source,branch:'feat/example',commit:'a'.repeat(40),status:'PASS',date:'2026-01-01',evidence:[{kind:'test',ref:'suite-1',status:'PASS'},{kind:'ci',ref:'run-1',status:'PASS'}],nextAction:'Review the next milestone',rollback:'Keep prior commit'};
const grant={scopes:['read','write'],read_sources:[source],write_source:source,available_operations:['get_page','edit_page']};
const old=renderManagedCheckpoint(draft);
const page={source_id:source,slug:'current-checkpoint',revision:'revision-1',content:'Intro stays\n'+old+'\nFooter stays'};
const base={repository,mappings:[mapping],grant,page,expectedRevision:'revision-1',draft};
const run=changes=>planCheckpoint({...base,...changes});
assert.equal(run({}).status,'UNCHANGED');
assert.equal(run({draft:{...draft,date:'2026-01-02',evidence:[...draft.evidence].reverse()}}).status,'UNCHANGED');
assert.equal(run({draft:{...draft,evidence:[...draft.evidence,draft.evidence[0]]}}).status,'UNCHANGED');
const changed={...draft,commit:'b'.repeat(40)};
const plan=run({draft:changed});
assert.equal(plan.status,'READY');assert.equal(plan.operation.name,'edit_page');
assert.equal(plan.operation.arguments.expected_revision,'revision-1');
assert.equal(plan.operation.arguments.source_id,source);
assert.equal(plan.operation.arguments.edits[0].old_text,old);
const replaced=page.content.replace(old,plan.operation.arguments.edits[0].new_text);
assert.ok(replaced.startsWith('Intro stays\n'));assert.ok(replaced.endsWith('\nFooter stays'));
assert.equal(run({draft:changed}).operation.arguments.request_id,plan.operation.arguments.request_id);
assert.equal(run({page:{...page,revision:'revision-2',content:replaced},expectedRevision:'revision-2',draft:changed}).status,'UNCHANGED');
assert.notEqual(run({page:{...page,revision:'revision-2'},expectedRevision:'revision-2',draft:changed}).operation.arguments.request_id,plan.operation.arguments.request_id);
for(const [changes,reason] of [
 [{expectedRevision:'stale'},'REVISION_CONFLICT'],
 [{grant:{...grant,write_source:'default'}},'SOURCE_DENIED'],
 [{grant:{...grant,scopes:['read']}},'SOURCE_DENIED'],
 [{grant:{...grant,available_operations:['get_page']}},'SOURCE_DENIED'],
 [{page:{...page,source_id:'other'}},'PAGE_MISMATCH'],
 [{page:{...page,deleted_at:'2026-01-02'}},'PAGE_MISMATCH'],
 [{page:{source_id:page.source_id,slug:page.slug,quoted:true}},'PAGE_QUOTED'],
 [{page:{missing:true}},'PAGE_MISSING'],
 [{page:{...page,content:'Old unmanaged notes'}},'MANAGED_BLOCK_MISSING'],
 [{page:{...page,content:old+'\n'+old}},'MANAGED_BLOCK_INVALID'],
 [{page:{...page,content:old.replace('suite-1','tampered')}},'MANAGED_BLOCK_INVALID'],
 [{draft:{...draft,source:'other'}},'DRAFT_MISMATCH'],
 [{draft:{...draft,date:'2026-02-30'}},'INVALID_DRAFT'],
 [{draft:{...draft,commit:'short'}},'INVALID_DRAFT'],
 [{draft:{...draft,evidence:[{...draft.evidence[0],status:'FAIL'}]}},'INVALID_DRAFT'],
 [{draft:{...draft,evidence:[...draft.evidence,{...draft.evidence[0],status:'FAIL'}]}},'INVALID_DRAFT']
])assert.deepEqual(run(changes),{status:'BLOCKED',reason});
const foreign=renderManagedCheckpoint({...draft,repository:'example.org/team/other'});
assert.equal(run({page:{...page,content:foreign}}).reason,'CHECKPOINT_MISMATCH');
console.log('Checkpoint plan: scoped write, CAS revision, deterministic retry and semantic deduplication PASS');
