// Private local terminal only. Never print credentials or memory.
import {createServer} from 'node:http';
import {createReadOAuth} from '../core/read-oauth.mjs';
import {withCredentialStore} from '../core/oauth-credential-store.mjs';
import {credentialRecord,currentReadCredential} from '../core/oauth-refresh.mjs';
import {connectHttp} from '../core/http-client.mjs';
import {createMcpTransport} from '../core/mcp-transport.mjs';
import {normalizeGrant} from '../core/gbrain-response.mjs';

const [mode,url,resourceMetadataUrl,portText='18777']=process.argv.slice(2);
const port=Number(portText);
if(!['authorize','reauthorize','check','refresh'].includes(mode)||!url||!resourceMetadataUrl||!Number.isInteger(port)||port<1024||port>65535){
 console.error('Usage: node scripts/read-oauth-session.mjs authorize|reauthorize|check|refresh HTTPS_MCP_URL HTTPS_METADATA_URL [PORT]');process.exit(2);
}
async function checkGrant(accessToken){
 const client=await connectHttp({url,accessToken});
 try{
  const raw=await createMcpTransport(client)('whoami',{},{signal:AbortSignal.timeout(5000)});
  if(!Array.isArray(raw.scopes)||raw.scopes.length!==1||raw.scopes[0]!=='read')throw new Error('Unexpected server grant');
  const grant=normalizeGrant(raw);
  if(!grant.readSources.length)throw new Error('No authorized sources');
  return grant.readSources.length;
 }finally{await client.close().catch(()=>{});}
}
async function authorize(){
 const redirectUrl='http://127.0.0.1:'+port+'/callback';
 let record;
 const session=createReadOAuth({url,resourceMetadataUrl,redirectUrl,onAuthorized:({registration,token})=>{record=credentialRecord({url,resourceMetadataUrl,registration,token});}});
 let resolveCallback,rejectCallback,busy=false;
 const callback=new Promise((resolve,reject)=>{resolveCallback=resolve;rejectCallback=reject;});
 void callback.catch(()=>{});
 const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
  if(req.method!=='GET'||!req.url?.startsWith('/callback?')||busy){res.writeHead(404).end('Not found');return;}
  busy=true;
  try{
   await session.complete(new URL(req.url,redirectUrl).href);
   res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8'}).end('Authorization received. Return to terminal to verify.');
   resolveCallback();
  }catch{res.writeHead(400).end('Authorization failed. Return to terminal.');rejectCallback(new Error('OAuth callback rejected'));}
 });
 const timer=setTimeout(()=>rejectCallback(new Error('Authorization timed out')),300000);
 try{
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  console.log('Open this authorization URL in a browser with access to the loopback callback:');
  console.log(await session.begin());
  await callback;return record;
 }finally{clearTimeout(timer);server.closeAllConnections();if(server.listening)await new Promise(resolve=>server.close(resolve));}
}
try{
 await withCredentialStore({url},async store=>{
  const old=await store.read();
  if(mode==='authorize'||mode==='reauthorize'){
   if(old&&mode==='authorize')throw new Error('Credential already exists; use check or reauthorize');
   const record=await authorize();
   const count=await checkGrant(record.accessToken);
   await store.write(record);
   console.log('READ_OAUTH_PERSIST_PASS; authorized sources:',count);
  }else{
   if(!old)throw new Error('Authorization required');
   const record=await currentReadCredential({record:old,url,resourceMetadataUrl,forceRefresh:mode==='refresh'});
   // Do not persist a refreshed grant until the live server confirms read-only identity.
   const count=await checkGrant(record.accessToken);
   if(record!==old)await store.write(record);
   console.log('READ_OAUTH_SESSION_PASS; authorized sources:',count,'refreshed:',record!==old);
  }
 });
}catch{
 console.error('READ_OAUTH_SESSION_BLOCKED; no credential or memory printed');process.exitCode=1;
}
