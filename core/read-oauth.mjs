import {randomBytes, timingSafeEqual} from 'node:crypto';
import {auth} from '@modelcontextprotocol/sdk/client/auth.js';

// One ephemeral OAuth session. No credential files, shared tokens, or implicit scope escalation.
// clientId: optional owner-registered public client for servers without dynamic registration.
export function createReadOAuth({clientId,...options}) {
 if(clientId!==undefined&&(typeof clientId!=='string'||!/^[A-Za-z0-9_.:-]{1,200}$/.test(clientId)))throw new Error('Invalid client id');
 return createScopedOAuth({...options,preregistered:clientId,scope:'read',clientName:'gbrain-agent-memory-read',label:'Read'});
}
// Same session for the opt-in checkpoint acceptance run; the token must carry exactly "read write".
// Nothing is persisted; only the public client ID is kept so the owner can grant this one client.
// clientId: a public client the owner registered beforehand, for servers without dynamic registration.
export function createCheckpointOAuth({onAuthorized,clientId:preregistered,...options}) {
 if(preregistered!==undefined&&(typeof preregistered!=='string'||!/^[A-Za-z0-9_.:-]{1,200}$/.test(preregistered)))throw new Error('Invalid client id');
 let clientId;
 const session=createScopedOAuth({...options,preregistered,scope:'read write',clientName:'gbrain-agent-memory-checkpoint-acceptance',label:'Checkpoint',onAuthorized:({registration})=>{clientId=registration?.client_id;}});
 return {begin:()=>session.begin(),complete:async cb=>({accessToken:await session.complete(cb),clientId}),};
}
function createScopedOAuth({url,resourceMetadataUrl,redirectUrl,fetchFn=fetch,onAuthorized,scope,clientName,label,preregistered}) {
 const endpoint=new URL(url), metadata=new URL(resourceMetadataUrl), redirect=new URL(redirectUrl);
 const safe=u=>u.protocol==='https:' && u.origin===endpoint.origin && !u.username && !u.password && !u.hash;
 if(!safe(endpoint)||endpoint.search||!safe(metadata)||metadata.search) throw new Error('Invalid OAuth endpoint');
 if(redirect.protocol!=='http:'||redirect.hostname!=='127.0.0.1'||!redirect.port||redirect.username||redirect.password||redirect.search||redirect.hash) throw new Error('Invalid callback');
 const state=randomBytes(32).toString('base64url');
 let registration=preregistered?{client_id:preregistered,token_endpoint_auth_method:'none'}:undefined, token, verifier, authorizationUrl, phase='initial';
 const scopedFetch=async(input,init)=>{
  const u=new URL(typeof input==='string'||input instanceof URL?input:input.url);
  if(!safe(u)) throw new Error('Cross-origin OAuth request denied');
  return fetchFn(input,{...init,signal:AbortSignal.timeout(10000),redirect:'error'});
 };
 const provider={
  redirectUrl:redirect,
  clientMetadata:{client_name:clientName,redirect_uris:[redirect.href],grant_types:['authorization_code','refresh_token'],response_types:['code'],token_endpoint_auth_method:'none',scope},
  state:()=>state, clientInformation:()=>registration,
  saveClientInformation:v=>{registration=v;},
  tokens:()=>token,
  saveTokens:v=>{
   if(typeof v.access_token!=='string'||!v.access_token||/[\s\r\n]/.test(v.access_token)||v.token_type?.toLowerCase()!=='bearer'||(v.scope!==undefined&&v.scope!==scope)) throw new Error('Unexpected OAuth token or scope');
   token=v;
  },
  saveCodeVerifier:v=>{verifier=v;},codeVerifier:()=>verifier,
  redirectToAuthorization:u=>{
   if(!safe(u)||u.searchParams.get('scope')!==scope||u.searchParams.get('state')!==state||u.searchParams.get('code_challenge_method')!=='S256')throw new Error('Unexpected OAuth authorization');
   authorizationUrl=u.href;
  }
 };
 const options={serverUrl:endpoint,resourceMetadataUrl:metadata,scope,fetchFn:scopedFetch};
 return {
  async begin(){
   if(phase!=='initial')throw new Error('OAuth session already started');
   phase='starting';
   try {
    if(await auth(provider,options)!=='REDIRECT'||!authorizationUrl)throw new Error('Authorization required');
    phase='pending';return authorizationUrl;
   }catch{phase='failed';throw new Error(label+' OAuth initialization failed');}
  },
  async complete(callbackUrl){
   if(phase!=='pending')throw new Error('OAuth session not pending');
   const cb=new URL(callbackUrl);
   if(cb.origin!==redirect.origin||cb.pathname!==redirect.pathname||cb.username||cb.password||cb.hash||cb.searchParams.has('error'))throw new Error('Invalid OAuth callback');
   const states=cb.searchParams.getAll('state'),codes=cb.searchParams.getAll('code');
   const got=Buffer.from(states[0]??''), expected=Buffer.from(state);
   if(states.length!==1||codes.length!==1||!codes[0]||got.length!==expected.length||!timingSafeEqual(got,expected))throw new Error('Invalid OAuth callback state');
   phase='exchanging';
   try{
    if(await auth(provider,{...options,authorizationCode:codes[0]})!=='AUTHORIZED'||!token)throw new Error('Authorization failed');
    if(onAuthorized)await onAuthorized({registration,token});
    phase='complete';return token.access_token;
   }catch{phase='failed';throw new Error(label+' OAuth exchange failed');}
   finally{token=undefined;verifier=undefined;registration=undefined;authorizationUrl=undefined;}
  }
 };
}
