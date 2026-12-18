import assert from 'node:assert/strict';
import {repositoryId,detectRepository} from '../core/git-repository.mjs';
assert.equal(repositoryId('https://example.org/team/project.git'),'example.org/team/project');
assert.equal(repositoryId('git@example.org:team/project.git'),'example.org/team/project');
assert.equal(repositoryId('ssh://git@example.org/team/project.git'),'example.org/team/project');
for(const bad of ['https://user:secret@example.org/team/project','file:///tmp/project','https://example.org/team/project?token=secret','https://example.org/team/../project','invalid']){
 assert.equal(repositoryId(bad),null);
}
assert.equal(await detectRepository('/nonexistent-example-directory'),null);
console.log('Git repository detection fixtures PASS');
