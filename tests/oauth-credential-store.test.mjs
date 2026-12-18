import assert from 'node:assert/strict';
import {mkdtemp,rm,lstat,readdir,chmod,symlink,unlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {withCredentialStore} from '../core/oauth-credential-store.mjs';
const home=await mkdtemp(join(tmpdir(),'gbrain-store-test-')),url='https://example.org/mcp',dir=join(home,'.gbrain-agent-memory');
try{
 await withCredentialStore({url,home},async store=>{
  assert.equal(await store.read(),null);
  await assert.rejects(()=>withCredentialStore({url,home},()=>{}),/locked/);
  await store.write({fixture:'first'});assert.deepEqual(await store.read(),{fixture:'first'});
  await store.write({fixture:'rotated'});assert.deepEqual(await store.read(),{fixture:'rotated'});
 });
 const [file]=await readdir(dir);const path=join(dir,file);
 assert.equal((await lstat(dir)).mode&0o777,0o700);assert.equal((await lstat(path)).mode&0o777,0o600);
 await withCredentialStore({url,home},async store=>assert.deepEqual(await store.read(),{fixture:'rotated'}));
 await withCredentialStore({url:'https://example.org/mcp2',home},async store=>assert.equal(await store.read(),null));
 await chmod(path,0o644);
 await assert.rejects(()=>withCredentialStore({url,home},store=>store.read()),/Unsafe/);
 await chmod(path,0o600);await unlink(path);await symlink('/etc/passwd',path);
 await assert.rejects(()=>withCredentialStore({url,home},store=>store.read()),/Unsafe/);
 await assert.rejects(()=>withCredentialStore({url,home},store=>store.write({fixture:'x'})),/Unsafe/);
 await chmod(dir,0o755);await assert.rejects(()=>withCredentialStore({url,home},()=>{}),/Unsafe/);
}finally{await rm(home,{recursive:true,force:true});}
console.log('Credential store lock, rotation, endpoint isolation, permissions and symlink rejection PASS');
