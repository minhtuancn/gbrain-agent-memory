import {constants} from 'node:fs';
import {mkdir,open,rename,unlink,lstat,realpath} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {createHash,randomBytes} from 'node:crypto';

const MAX_BYTES=32768;
const uid=()=>process.getuid();
const controlled=(s,type)=>s.uid===uid() && (s.mode&0o777) === (type==='dir'?0o700:0o600) && (type==='dir'?s.isDirectory():s.isFile()&&s.nlink===1);
function endpointKey(url){
 const u=new URL(url);
 if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash)throw new Error('Invalid credential endpoint');
 return createHash('sha256').update(u.href).digest('hex');
}
// Linux/POSIX private home directory; do not place credentials inside a repo or shared mount.
export async function withCredentialStore({url,home=homedir()},work){
 const key=endpointKey(url);
 if(!process.getuid||!constants.O_NOFOLLOW)throw new Error('Unsupported credential filesystem');
 const base=await realpath(home);
 const homeStat=await lstat(base);if(!homeStat.isDirectory()||homeStat.uid!==uid()||(homeStat.mode&0o022)!==0)throw new Error('Unsafe home directory');
 const dir=join(base,'.gbrain-agent-memory');
 await mkdir(dir,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
 if(!controlled(await lstat(dir),'dir')||await realpath(dir)!==dir)throw new Error('Unsafe credential directory');
 const path=join(dir,key+'.json'),lock=join(dir,key+'.lock');
 let handle;
 try{handle=await open(lock,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);}
 catch(e){if(e.code==='EEXIST')throw new Error('Credential store locked');throw e;}
 try{
  await handle.writeFile(String(process.pid)+'\n');await handle.sync();
  return await work({
   async read(){
    let f;
    try{f=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);}
    catch(e){if(e.code==='ENOENT')return null;throw new Error('Unsafe credential file');}
    try{
     const st=await f.stat();if(!controlled(st,'file')||st.size>MAX_BYTES)throw new Error('Unsafe credential file');
     return JSON.parse(await f.readFile('utf8'));
    }finally{await f.close();}
   },
   async write(record){
    const data=JSON.stringify(record);
    if(Buffer.byteLength(data)>MAX_BYTES)throw new Error('Credential record too large');
    try{if(!controlled(await lstat(path),'file'))throw new Error('Unsafe credential file');}catch(e){if(e.code!=='ENOENT')throw e;}
    const tmp=join(dir,key+'.'+randomBytes(12).toString('hex')+'.tmp');
    const f=await open(tmp,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
    try{
     await f.writeFile(data);await f.sync();await f.close();await rename(tmp,path);
     const d=await open(dir,constants.O_RDONLY|constants.O_DIRECTORY);try{await d.sync();}finally{await d.close();}
    }finally{await f.close().catch(()=>{});await unlink(tmp).catch(()=>{});}
   }
  });
 }finally{await handle.close();await unlink(lock);}
}
