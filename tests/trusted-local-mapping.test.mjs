import assert from 'node:assert/strict';
import {mkdtemp,writeFile,mkdir,chmod,symlink,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {readTrustedMapping,detectTrustedRepository} from '../core/trusted-local-mapping.mjs';
const work=await realpath(await mkdtemp(join(tmpdir(),'gbrain-map-test-')));
try{
 const root=join(work,'repo'),sub=join(root,'sub'),other=join(work,'other'),manifest=join(work,'map.json');
 await mkdir(sub,{recursive:true});await mkdir(other);
 const git=(cwd,...args)=>execFileSync('git',args,{cwd,stdio:'ignore'});
 git(root,'init','-q');git(root,'remote','add','origin','https://example.org/team/project.git');
 const m={repository:'example.org/team/project',project:'fixture',source:'fixture',checkoutRoots:[root]};
 await writeFile(manifest,JSON.stringify({version:1,mappings:[m]}),{mode:0o600});
 const mappings=await readTrustedMapping(manifest);
 assert.equal(await detectTrustedRepository(sub,mappings),m.repository);
 assert.equal(await detectTrustedRepository(other,mappings),null);
 assert.equal(await detectTrustedRepository(sub,[{...m,repository:'example.org/team/wrong'}]),null);
 assert.equal(await detectTrustedRepository(sub,[m,m]),null);
 const alias=join(work,'alias');await symlink(root,alias);
 assert.equal(await detectTrustedRepository(sub,[{...m,checkoutRoots:[alias]}]),null);
 git(sub,'init','-q');git(sub,'remote','add','origin','https://example.org/team/project.git');
 assert.equal(await detectTrustedRepository(sub,mappings),null);
 git(root,'config','--add','remote.origin.url','https://example.org/team/second.git');
 assert.equal(await detectTrustedRepository(root,mappings),null);
 await chmod(manifest,0o644);await assert.rejects(()=>readTrustedMapping(manifest),/Unsafe/);
 const link=join(work,'map-link');await symlink(manifest,link);await assert.rejects(()=>readTrustedMapping(link));
}finally{await rm(work,{recursive:true,force:true});}
console.log('Trusted local mapping: exact root/origin, permissions, nested repos and symlinks PASS');
