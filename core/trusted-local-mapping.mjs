import {constants} from 'node:fs';
import {open,realpath} from 'node:fs/promises';
import {isAbsolute,relative,sep} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {repositoryId} from './git-repository.mjs';
const run=promisify(execFile);
const MAX=65536;
// Manifest is operator-owned local configuration, not supplied by the repo or its memory.
export async function readTrustedMapping(path){
 if(!isAbsolute(path)||!process.getuid||!constants.O_NOFOLLOW)throw new Error('Unsafe mapping path');
 const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const st=await file.stat();
  if(!st.isFile()||st.nlink!==1||st.uid!==process.getuid()||(st.mode&0o777)!==0o600||st.size>MAX)throw new Error('Unsafe mapping file');
  const parsed=JSON.parse(await file.readFile('utf8'));
  if(parsed?.version!==1||!Array.isArray(parsed.mappings)||parsed.mappings.length>100)throw new Error('Invalid mapping manifest');
  for(const m of parsed.mappings){
   const paths=(v,max)=>v===undefined||(Array.isArray(v)&&v.length<=max&&v.every(p=>typeof p==='string'&&isAbsolute(p)));
   if(!m||typeof m.repository!=='string'||typeof m.project!=='string'||typeof m.source!=='string'||!paths(m.checkoutRoots,20)||!paths(m.checkoutParents,10)||!((m.checkoutRoots?.length||0)+(m.checkoutParents?.length||0)))throw new Error('Invalid mapping entry');
  }
  return parsed.mappings;
 }finally{await file.close();}
}
function within(root,cwd){
 const rel=relative(root,cwd);
 return rel===''||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep));
}
// Trust only a manifest-declared exact Git root, for this invocation; never modify global Git settings.
export async function detectTrustedRepository(cwd,mappings){
 try{
  const current=await realpath(cwd), candidates=[];
  for(const m of mappings){
   for(const root of m.checkoutRoots||[]){
    let canonical;try{canonical=await realpath(root);}catch{continue;}
    if(canonical!==root||!within(canonical,current))continue;
    candidates.push({root:canonical,repository:m.repository});
   }
   // A declared parent trusts only its direct child directories as candidate checkouts (per-agent worktrees).
   for(const parent of m.checkoutParents||[]){
    let canonical;try{canonical=await realpath(parent);}catch{continue;}
    if(canonical!==parent||canonical===current||!within(canonical,current))continue;
    const child=relative(canonical,current).split(sep)[0];
    candidates.push({root:canonical+sep+child,repository:m.repository});
   }
  }
  // Exactly one candidate root; the exact origin then selects exactly one entry (a parent may hold several repos).
  const roots=new Set(candidates.map(c=>c.root));
  if(roots.size!==1)return null;
  const [root]=roots;
  // Prevent caller environment from redirecting Git operations to another repo.
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('GIT_')));
  const git=args=>run('git',['-c','safe.directory='+root,...args],{cwd:current,env,timeout:2000,maxBuffer:8192});
  const top=await git(['rev-parse','--show-toplevel']);
  if(await realpath(top.stdout.trim())!==root)return null;
  const remotes=(await git(['config','--local','--get-all','remote.origin.url'])).stdout.trim().split('\n');
  const id=remotes.length===1?repositoryId(remotes[0]):null;
  const matches=candidates.filter(c=>c.repository===id);
  return id&&matches.length===1?id:null;
 }catch{return null;}
}
