// Interactive, one-shot live acceptance for revision-aware checkpoints (issue #2).
// Writes only to one dedicated test source. No token, page content or memory is printed or stored.
import {createServer} from 'node:http';
import {createInterface} from 'node:readline';
import {dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createCheckpointOAuth} from '../core/read-oauth.mjs';
import {connectHttp} from '../core/http-client.mjs';
import {createMcpTransport} from '../core/mcp-transport.mjs';
import {createCheckpointClient} from '../core/gbrain-client.mjs';
import {checkpointSession,checkpointInitSession} from '../core/checkpoint-session.mjs';
import {resolveAcceptanceCommit} from '../core/acceptance-commit.mjs';

const [url,resourceMetadataUrl,source,portText='18778']=process.argv.slice(2);
const port=Number(portText);
if(!url||!resourceMetadataUrl||!/^[a-z0-9][a-z0-9-]{2,62}$/.test(source??'')||['default','conversations','infrastructure'].includes(source)||!Number.isInteger(port)||port<1024||port>65535){
 console.error('Usage: node scripts/checkpoint-acceptance.mjs HTTPS_MCP_URL HTTPS_METADATA_URL TEST_SOURCE [PORT]');
 console.error('TEST_SOURCE must be a dedicated, empty test source, never default, conversations or infrastructure.');
 process.exit(2);
}
const report=(step,r)=>console.log('CHECKPOINT_ACCEPTANCE',step,r.status+(r.reason?' '+r.reason:''));
// A synthetic repository identity that can never match a real checkout mapping.
const repository='acceptance.invalid/gbrain-agent-memory';
const mappings=[{repository,project:source,source}];
const commit=resolveAcceptanceCommit({cwd:dirname(fileURLToPath(import.meta.url))});
if(!commit){console.error('Set GAM_ACCEPTANCE_COMMIT to the 40- or 64-character commit of this release, or run from a Git checkout.');process.exit(2);}
const draft=nextAction=>({repository,project:source,source,branch:'acceptance',commit,date:new Date().toISOString().slice(0,10),status:'PASS',evidence:[{kind:'manual',ref:'checkpoint-acceptance',status:'PASS'}],nextAction,rollback:'Delete the test source'});

// A short-lived bearer token limited to the test source skips the OAuth flow. It is read once and removed from the environment.
const token=process.env.GAM_ACCEPTANCE_TOKEN;delete process.env.GAM_ACCEPTANCE_TOKEN;
if(token!==undefined&&!/^[A-Za-z0-9._~+/=-]{16,4096}$/.test(token)){console.error('GAM_ACCEPTANCE_TOKEN is not a valid bearer token.');process.exit(2);}
const redirectUrl='http://127.0.0.1:'+port+'/callback';
// Servers without dynamic client registration need a public client the owner registered for redirectUrl.
const preregistered=process.env.GAM_ACCEPTANCE_CLIENT_ID||undefined;
let session;
try{session=createCheckpointOAuth({url,resourceMetadataUrl,redirectUrl,clientId:preregistered});}
catch{console.error('GAM_ACCEPTANCE_CLIENT_ID is not a valid client id.');process.exit(2);}
let resolveCallback,rejectCallback,client,busy=false;
const callback=new Promise((resolve,reject)=>{resolveCallback=resolve;rejectCallback=reject;});
void callback.catch(()=>{});
const server=createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
 if(req.method!=='GET'||!req.url?.startsWith('/callback?')||busy){res.writeHead(404).end('Not found');return;}
 busy=true;
 try{resolveCallback(await session.complete(new URL(req.url,redirectUrl).href));res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8'}).end('Authorization received. Return to the terminal.');}
 catch{res.writeHead(400).end('Authorization failed. Return to the terminal.');rejectCallback(new Error('OAuth callback rejected'));}
});
const ask=q=>new Promise(resolve=>{const rl=createInterface({input:process.stdin,output:process.stdout});rl.question(q,a=>{rl.close();resolve(a);});});
const timer=setTimeout(()=>rejectCallback(new Error('Authorization timed out')),180000);
let ok=false;
try{
 let accessToken=token;
 if(!accessToken){
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
 let authorizationUrl;
 try{authorizationUrl=await session.begin();}
 catch(e){
  if(!preregistered)console.error('Authorization could not start. If the server has no dynamic client registration, register a public client for '+redirectUrl+' and set GAM_ACCEPTANCE_CLIENT_ID.');
  throw e;
 }
 console.log('1. Open this authorization URL in a browser that can reach the loopback callback:');
 console.log(authorizationUrl);
 const authorized=await callback;
 clearTimeout(timer);
 accessToken=authorized.accessToken;const clientId=authorized.clientId;
 if(typeof clientId!=='string'||!/^[A-Za-z0-9_.:-]{1,200}$/.test(clientId))throw new Error('No client id');
 if(!preregistered){
  console.log('2. On the GBrain host, preview and then apply a grant for this client only:');
  console.log('   gbrain auth rescope --client '+clientId+' --sources '+source+' --operations whoami,get_page,edit_page,put_page --dry-run');
  console.log('   Repeat without --dry-run after reviewing it.');
  await ask('3. Press Enter once the grant is applied (or Ctrl+C to stop without writing). ');
 }
 }
 clearTimeout(timer);
 client=await connectHttp({url,accessToken});
 const gbrain=createCheckpointClient(createMcpTransport(client,{allowWrite:true,allowCreate:true}));
 const grant=await gbrain.whoami();
 // The acceptance client must see and write only the test source.
 if(grant.write_source!==source||grant.read_sources.length!==1||grant.read_sources[0]!==source){report('grant',{status:'BLOCKED',reason:'GRANT_NOT_ISOLATED'});throw new Error('stop');}
 report('grant',{status:'PASS'});
 let page=await gbrain.getPage({source_id:source,slug:'current-checkpoint'});
 if(page?.missing){
  const init=await checkpointInitSession({repository,mappings,draft:draft('Initial acceptance checkpoint'),client:gbrain,execute:true});
  report('create',init);if(init.status!=='PASS')throw new Error('stop');
  page=await gbrain.getPage({source_id:source,slug:'current-checkpoint'});
 }else if(page?.quoted){report('read',{status:'BLOCKED',reason:'PAGE_QUOTED'});throw new Error('stop');}
 if(!page||typeof page.revision!=='string'){report('read',{status:'BLOCKED',reason:'PAGE_UNREADABLE'});throw new Error('stop');}
 const before=page.revision,next=draft('Acceptance run '+new Date().toISOString());
 const update=await checkpointSession({repository,mappings,expectedRevision:before,draft:next,client:gbrain,execute:true});
 report('update',update);if(update.status!=='PASS')throw new Error('stop');
 const dedup=await checkpointSession({repository,mappings,expectedRevision:update.revision,draft:next,client:gbrain,execute:true});
 report('dedup',dedup);
 const stale=await checkpointSession({repository,mappings,expectedRevision:before,draft:draft('Stale write must be refused'),client:gbrain,execute:true});
 report('stale',stale);
 ok=dedup.status==='UNCHANGED'&&stale.status==='BLOCKED'&&stale.reason==='REVISION_CONFLICT';
 console.log(ok?'CHECKPOINT_ACCEPTANCE_PASS':'CHECKPOINT_ACCEPTANCE_FAIL');
}catch(e){
 // Only this project's own short error text and machine codes are shown, never server message bodies.
 if(e?.message!=='stop')console.error('CHECKPOINT_ACCEPTANCE_BLOCKED',[/^[A-Za-z ]{1,60}$/.test(e?.message??'')?e.message:'',/^[a-z_]{1,64}$/.test(e?.code??'')?e.code:''].filter(Boolean).join(' '));
}finally{
 clearTimeout(timer);process.exitCode=ok?0:1;
 await client?.close().catch(()=>{});server.closeAllConnections();if(server.listening)await new Promise(resolve=>server.close(resolve));
}
