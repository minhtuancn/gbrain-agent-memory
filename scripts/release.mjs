// build OUT_DIR | install TGZ SHA256 | rollback | status. Operates only under ~/.gbrain-agent-memory/releases.
import {homedir} from 'node:os';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {mkdir} from 'node:fs/promises';
import {buildRelease,installRelease,rollbackRelease,releaseStatus} from '../core/release.mjs';
const [cmd,a,b]=process.argv.slice(2),home=process.env.GAM_HOME||homedir();
try{
 let r;
 if(cmd==='build'){const out=resolve(a||'dist');await mkdir(out,{recursive:true});r=await buildRelease({root:resolve(dirname(fileURLToPath(import.meta.url)),'..'),outDir:out});}
 else if(cmd==='install')r=await installRelease({home,file:resolve(a),sha256:b});
 else if(cmd==='rollback')r=await rollbackRelease({home});
 else if(cmd==='status')r=await releaseStatus({home});
 else throw new Error('Usage: release.mjs build [dir] | install <tgz> <sha256> | rollback | status');
 console.log(JSON.stringify(r));
}catch(e){console.log(JSON.stringify({status:'BLOCKED',reason:e.message}));process.exitCode=1;}
