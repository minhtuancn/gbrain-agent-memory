// Versioned release artifacts and host-local install/rollback. No hooks, no global configuration.
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {constants} from 'node:fs';
import {readFile,writeFile,mkdir,mkdtemp,rename,rm,lstat,readdir,symlink,cp,open,realpath} from 'node:fs/promises';
import {join,basename} from 'node:path';
const run=promisify(execFile);
export const VERSION_RE=/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]{1,40})?$/;
export const RELEASE_FILES=['adapters','core','scripts','skills','AGENTS.md','CHANGELOG.md','LICENSE','README.md','SECURITY.md','VERSION','package.json','package-lock.json'];
const ENV=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(?:TAR_|GZIP)/.test(k)));
const tar=args=>run('tar',args,{env:{...ENV,LC_ALL:'C'},timeout:60000,maxBuffer:1<<24});
export async function sha256File(path){return createHash('sha256').update(await readFile(path)).digest('hex');}
async function readVersion(dir){
 const v=(await readFile(join(dir,'VERSION'),'utf8')).trim();
 if(!VERSION_RE.test(v))throw new Error('Invalid VERSION');
 return v;
}
// Deterministic archive: sorted names, fixed mtime/owner, gzip without timestamp.
export async function buildRelease({root,outDir}){
 const version=await readVersion(root),name='gbrain-agent-memory-'+version;
 const stage=await mkdtemp(join(outDir,'.stage-'));
 try{
  await mkdir(join(stage,name));
  for(const f of RELEASE_FILES)await cp(join(root,f),join(stage,name,f),{recursive:true,errorOnExist:true,verbatimSymlinks:true});
  for await(const e of walk(join(stage,name)))if(e.isSymbolicLink())throw new Error('Symlinks are not allowed in releases');
  const file=join(outDir,name+'.tgz');
  await tar(['--sort=name','--mtime=@0','--owner=0','--group=0','--numeric-owner','--mode=u+rwX,go+rX,go-w','-I','gzip -n','-cf',file,'-C',stage,name]);
  const sha256=await sha256File(file);
  await writeFile(join(outDir,'SHA256SUMS'),`${sha256}  ${basename(file)}\n`);
  return {version,file,sha256};
 }finally{await rm(stage,{recursive:true,force:true});}
}
async function* walk(dir){for(const e of await readdir(dir,{withFileTypes:true})){yield e;if(e.isDirectory())yield* walk(join(dir,e.name));}}
async function privateDir(path){
 await mkdir(path,{recursive:true,mode:0o700});
 const st=await lstat(path);
 if(!st.isDirectory()||st.isSymbolicLink()||st.uid!==process.getuid()||(st.mode&0o077))throw new Error('Unsafe release directory');
}
const baseDir=home=>join(home,'.gbrain-agent-memory','releases');
async function readState(base){
 try{
  const s=JSON.parse(await readFile(join(base,'state.json'),'utf8'));
  if(s?.version!==1||(s.current!==null&&!VERSION_RE.test(s.current))||!Array.isArray(s.previous)||s.previous.some(v=>!VERSION_RE.test(v)))throw new Error('Invalid release state');
  return s;
 }catch(e){if(e.code==='ENOENT')return {version:1,current:null,previous:[]};throw e;}
}
async function commit(base,state){
 const tmp=join(base,'.state-'+process.pid+'.json');
 const fh=await open(tmp,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL,0o600);
 try{await fh.writeFile(JSON.stringify(state));await fh.sync();}finally{await fh.close();}
 await rename(tmp,join(base,'state.json'));
 const link=join(base,'.current-'+process.pid);
 await rm(link,{force:true});
 if(state.current){await symlink(join('versions',state.current),link);await rename(link,join(base,'current'));}
 else await rm(join(base,'current'),{force:true});
}
// Reject anything but regular files and directories under one top-level folder.
async function inspectArchive(file,expectedTop){
 const {stdout}=await tar(['-tvzf',file]);
 const lines=stdout.split('\n').filter(Boolean);
 if(!lines.length||lines.length>5000)throw new Error('Unexpected archive size');
 const names=(await tar(['-tzf',file])).stdout.split('\n').filter(Boolean);
 if(names.length!==lines.length)throw new Error('Archive listing mismatch');
 for(let i=0;i<lines.length;i++){
  const type=lines[i][0],n=names[i];
  if(type!=='-'&&type!=='d')throw new Error('Unsupported archive entry');
  if(n.startsWith('/')||n.split('/').includes('..')||n.includes('\\')||!(n===expectedTop+'/'||n.startsWith(expectedTop+'/')))throw new Error('Unsafe archive path');
 }
}
export async function installRelease({home,file,sha256}){
 if(typeof sha256!=='string'||!/^[0-9a-f]{64}$/.test(sha256))throw new Error('Expected SHA-256 required');
 if(await sha256File(file)!==sha256)throw new Error('Checksum mismatch');
 const m=/^gbrain-agent-memory-(.+)\.tgz$/.exec(basename(file));
 if(!m||!VERSION_RE.test(m[1]))throw new Error('Unexpected artifact name');
 const version=m[1],top='gbrain-agent-memory-'+version,base=baseDir(home);
 await privateDir(base);await privateDir(join(base,'versions'));
 await inspectArchive(file,top);
 const target=join(base,'versions',version);
 try{await lstat(target);throw new Error('Version already installed');}catch(e){if(e.code!=='ENOENT')throw e;}
 const stage=await mkdtemp(join(base,'.stage-'));
 try{
  await tar(['-xzf',file,'-C',stage,'--no-same-owner','--no-same-permissions','--no-overwrite-dir']);
  if(await readVersion(join(stage,top))!==version)throw new Error('VERSION mismatch');
  await rename(join(stage,top),target);
 }finally{await rm(stage,{recursive:true,force:true});}
 const state=await readState(base);
 const previous=state.current?[state.current,...state.previous.filter(v=>v!==state.current)].slice(0,10):state.previous;
 await commit(base,{version:1,current:version,previous});
 return {status:'INSTALLED',current:version,path:target};
}
export async function rollbackRelease({home}){
 const base=baseDir(home);await privateDir(base);
 const state=await readState(base);
 for(const [i,v] of state.previous.entries()){
  try{if(!(await lstat(join(base,'versions',v))).isDirectory())continue;}catch{continue;}
  await commit(base,{version:1,current:v,previous:[...state.previous.slice(i+1)]});
  return {status:'ROLLED_BACK',current:v,from:state.current};
 }
 throw new Error('No previous release available');
}
export async function releaseStatus({home}){
 const base=baseDir(home);
 const state=await readState(base);
 let link=null;try{link=basename(await realpath(join(base,'current')));}catch{}
 return {current:state.current,previous:state.previous,consistent:link===state.current};
}
