// Scans Git-tracked files only; prints file, line and rule, never the matched text.
import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {scanText,parseOperatorPatterns} from '../core/public-scan.mjs';
const root=process.argv[2]||process.cwd();
const files=execFileSync('git',['ls-files','-z'],{cwd:root,maxBuffer:1<<24}).toString().split('\0').filter(Boolean);
let extra=[];
if(process.env.GAM_SCAN_PATTERNS)extra=parseOperatorPatterns(await readFile(process.env.GAM_SCAN_PATTERNS,'utf8'));
let count=0;
for(const f of files){
 if(f==='package-lock.json')continue;
 const buf=await readFile(root+'/'+f);
 if(buf.includes(0))continue;
 for(const x of scanText(buf.toString('utf8'),{extra})){count++;console.log(`${f}:${x.line} ${x.rule}`);}
}
console.log(count?`Public scan: ${count} finding(s) BLOCKED`:`Public scan: ${files.length} tracked files PASS`);
if(count)process.exitCode=1;
