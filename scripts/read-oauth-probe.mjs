// Interactive, one-shot acceptance probe. Run from a private terminal; no token or memory is logged.
import {createServer} from 'node:http';
import {createReadOAuth} from '../core/read-oauth.mjs';
import {connectHttp} from '../core/http-client.mjs';
import {createMcpTransport} from '../core/mcp-transport.mjs';
import {normalizeGrant} from '../core/gbrain-response.mjs';
const [url,resourceMetadataUrl,portText='18777']=process.argv.slice(2);
const port=Number(portText);
if(!url||!resourceMetadataUrl||!Number.isInteger(port)||port<1024||port>65535){
 console.error('Usage: node scripts/read-oauth-probe.mjs HTTPS_MCP_URL HTTPS_METADATA_URL [PORT]');process.exit(2);
}
const redirectUrl='http://127.0.0.1:'+port+'/callback';
const session=createReadOAuth({url,resourceMetadataUrl,redirectUrl,clientId:process.env.GAM_READ_CLIENT_ID||undefined});
let resolveCallback,rejectCallback,client,busy=false;
const callback=new Promise((resolve,reject)=>{resolveCallback=resolve;rejectCallback=reject;});
void callback.catch(()=>{});
const server=createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 res.setHeader('Referrer-Policy','no-referrer');
 if(req.method!=='GET'||!req.url?.startsWith('/callback?')||busy){res.writeHead(404).end('Not found');return;}
 busy=true;
 try{
  const accessToken=await session.complete(new URL(req.url,redirectUrl).href);
  res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8'}).end('Authorization received. Return to the terminal.');
  resolveCallback(accessToken);
 }catch{
  res.writeHead(400).end('Authorization failed. Return to the terminal.');
  rejectCallback(new Error('OAuth callback rejected'));
 }
});
const timer=setTimeout(()=>rejectCallback(new Error('Authorization timed out')),180000);
try{
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
 console.log('Open this authorization URL in a browser with access to the loopback callback:');
 console.log(await session.begin());
 const accessToken=await callback;
 client=await connectHttp({url,accessToken});
 const raw=await createMcpTransport(client)('whoami',{});
 if(!Array.isArray(raw.scopes)||!raw.scopes.includes('read')||raw.scopes.includes('write'))throw new Error('Unexpected server grant');
 const grant=normalizeGrant(raw);
 if(!grant.readSources.length)throw new Error('No authorized sources');
 console.log('READ_OAUTH_WHOAMI_PASS; authorized sources:',grant.readSources.length);
}catch{
 console.error('READ_OAUTH_WHOAMI_BLOCKED');process.exitCode=1;
}finally{
 clearTimeout(timer);await client?.close().catch(()=>{});server.closeAllConnections();if(server.listening)await new Promise(resolve=>server.close(resolve));
}
