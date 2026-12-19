import assert from 'node:assert/strict';
import {createReadOAuth} from '../core/read-oauth.mjs';
const origin='https://example.org',url=origin+'/mcp',resourceMetadataUrl=origin+'/.well-known/oauth-protected-resource/mcp',redirectUrl='http://127.0.0.1:18777/callback';
const response=(data,status=200)=>Response.json(data,{status});
function fixture(scope='read',crossOrigin=false,onAuthorized){
 const calls=[];
 const fetchFn=async(input,init)=>{
  const u=new URL(input);calls.push(u.pathname);
  assert.equal(init.redirect,'error');
  if(u.pathname.includes('oauth-protected-resource')) return response({resource:url,authorization_servers:[origin],scopes_supported:['read','write']});
  if(u.pathname.includes('oauth-authorization-server')||u.pathname.includes('openid-configuration'))return response({issuer:origin,authorization_endpoint:(crossOrigin?'https://other.example':origin)+'/authorize',token_endpoint:origin+'/token',registration_endpoint:origin+'/register',response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],code_challenge_methods_supported:['S256']});
  if(u.pathname==='/register'){
   const body=JSON.parse(init.body);
   assert.equal(body.scope,'read');assert.equal(body.token_endpoint_auth_method,'none');
   return response({...body,client_id:'fixture-client'},201);
  }
  if(u.pathname==='/token'){
   const body=new URLSearchParams(init.body);assert.equal(body.get('code'),'fixture-code');assert.ok(body.get('code_verifier'));
   return response({access_token:'fixture-access',token_type:'Bearer',scope,refresh_token:'fixture-refresh'});
  }
  throw new Error('Unexpected endpoint');
 };
 return {session:createReadOAuth({url,resourceMetadataUrl,redirectUrl,fetchFn,onAuthorized}),calls};
}
{
 let saved;
 const {session,calls}=fixture("read",false,value=>{saved=value;});
 const authorization=new URL(await session.begin());
 assert.equal(authorization.searchParams.get('scope'),'read');
 assert.equal(authorization.searchParams.get('code_challenge_method'),'S256');
 await assert.rejects(()=>session.complete(redirectUrl+'?code=wrong&state=wrong'),/state/);
 assert.ok(!calls.includes('/token'));
 const callback=new URL(redirectUrl);callback.searchParams.set('code','fixture-code');callback.searchParams.set('state',authorization.searchParams.get('state'));
 assert.equal(await session.complete(callback.href),'fixture-access');
 assert.equal(saved.registration.client_id,'fixture-client');assert.equal(saved.token.refresh_token,'fixture-refresh');
 await assert.rejects(()=>session.complete(callback.href),/not pending/);
}
{
 const {session}=fixture('read write');
 const a=new URL(await session.begin());const cb=new URL(redirectUrl);cb.searchParams.set('code','fixture-code');cb.searchParams.set('state',a.searchParams.get('state'));
 await assert.rejects(()=>session.complete(cb.href),/exchange failed/);
}
await assert.rejects(()=>fixture('read',true).session.begin(),/initialization failed/);
assert.throws(()=>createReadOAuth({url,resourceMetadataUrl:'https://other.example/metadata',redirectUrl}),/endpoint/);
assert.throws(()=>createReadOAuth({url,resourceMetadataUrl,redirectUrl:'http://0.0.0.0:18777/callback'}),/callback/);
{
 // Pre-registered public client: no registration request, client_id sent on authorize and token.
 const calls=[];
 const fetchFn=async(input,init)=>{
  const u=new URL(input);calls.push(u.pathname);
  if(u.pathname.includes('oauth-protected-resource'))return response({resource:url,authorization_servers:[origin],scopes_supported:['read','write']});
  if(u.pathname.includes('oauth-authorization-server')||u.pathname.includes('openid-configuration'))return response({issuer:origin,authorization_endpoint:origin+'/authorize',token_endpoint:origin+'/token',response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],code_challenge_methods_supported:['S256']});
  if(u.pathname==='/token'){assert.equal(new URLSearchParams(init.body).get('client_id'),'owner-read');return response({access_token:'fixture-access',token_type:'Bearer',scope:'read',refresh_token:'r'});}
  throw new Error('Unexpected endpoint');
 };
 let saved;
 const session=createReadOAuth({url,resourceMetadataUrl,redirectUrl,fetchFn,clientId:'owner-read',onAuthorized:v=>{saved=v;}});
 const a=new URL(await session.begin());assert.equal(a.searchParams.get('client_id'),'owner-read');
 const cb=new URL(redirectUrl);cb.searchParams.set('code','fixture-code');cb.searchParams.set('state',a.searchParams.get('state'));
 assert.equal(await session.complete(cb.href),'fixture-access');
 assert.equal(saved.registration.client_id,'owner-read');assert.ok(!calls.includes('/register'));
 assert.throws(()=>createReadOAuth({url,resourceMetadataUrl,redirectUrl,clientId:''}),/Invalid client id/);
}
console.log('Read-only OAuth PKCE, state, scope and origin checks PASS');
