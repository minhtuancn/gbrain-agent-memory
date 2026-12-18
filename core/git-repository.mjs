import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const run=promisify(execFile);
export function repositoryId(remote) {
 if(typeof remote!=='string' || /(?:^|\/)\.{1,2}(?:\/|$)/.test(remote) || remote.includes('%')) return null;
 let host,path;
 try {
  if(/^git@[^:]+:/.test(remote)){const m=/^git@([^:]+):(.+)$/.exec(remote);host=m[1];path=m[2];}
  else {const u=new URL(remote);if(!['https:','ssh:'].includes(u.protocol)||u.password||u.search||u.hash||u.port||(u.username&&u.username!=='git'))return null;host=u.hostname;path=u.pathname.slice(1);}
 } catch{return null;}
 path=path.replace(/\.git$/,'');
 if(!/^[a-zA-Z0-9.-]+$/.test(host)||!/^([a-zA-Z0-9_-][a-zA-Z0-9_.-]*\/)+[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(path))return null;
 return host.toLowerCase()+'/'+path;
}
export async function detectRepository(cwd){
 try {const {stdout}=await run('git',['remote','get-url','origin'],{cwd,timeout:2000,maxBuffer:8192});return repositoryId(stdout.trim());}catch{return null;}
}
