import {execFileSync} from 'node:child_process';
const HEX=/^[a-f0-9]{40}$|^[a-f0-9]{64}$/;
// Commit to record in the acceptance checkpoint. An explicit GAM_ACCEPTANCE_COMMIT wins, so an
// installed release (which ships without .git) can still run; otherwise use the checkout's HEAD.
export function resolveAcceptanceCommit({cwd,env=process.env,git=()=>execFileSync('git',['rev-parse','HEAD'],{cwd,encoding:'utf8',stdio:['ignore','pipe','ignore']})}={}){
 const explicit=env.GAM_ACCEPTANCE_COMMIT;
 if(explicit!==undefined)return HEX.test(explicit)?explicit:null;
 try{const head=git().trim();return HEX.test(head)?head:null;}catch{return null;}
}
