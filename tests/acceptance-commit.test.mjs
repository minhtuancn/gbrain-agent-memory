import assert from 'node:assert/strict';
import {resolveAcceptanceCommit} from '../core/acceptance-commit.mjs';
const sha='a'.repeat(40),fail=()=>{throw new Error('fatal: not a git repository');};
assert.equal(resolveAcceptanceCommit({env:{},git:()=>sha+'\n'}),sha);
// An installed release has no .git: the explicit commit is used and git is not needed.
assert.equal(resolveAcceptanceCommit({env:{GAM_ACCEPTANCE_COMMIT:'b'.repeat(64)},git:fail}),'b'.repeat(64));
assert.equal(resolveAcceptanceCommit({env:{},git:fail}),null);
assert.equal(resolveAcceptanceCommit({env:{GAM_ACCEPTANCE_COMMIT:'not-a-sha'},git:()=>sha}),null);
assert.equal(resolveAcceptanceCommit({env:{},git:()=>'garbage'}),null);
console.log('Acceptance commit: checkout HEAD, explicit commit for releases, invalid values PASS');
