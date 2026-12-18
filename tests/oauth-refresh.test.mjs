import assert from 'node:assert/strict';
import {credentialRecord,currentReadCredential} from '../core/oauth-refresh.mjs';
const origin='https://example.org',url=origin+'/mcp',resourceMetadataUrl=origin+'/.well-known/oauth-protected-resource/mcp';
const now=1000000,registration={issuer:origin,client_id:'fixture-client',token_endpoint_auth_method:'none'};
const token={token_type:'Bearer',access_token:'fixture-access',refresh_token:'fixture-refresh',expires_in:600,scope:'read'};
const config={url,resourceMetadataUrl,registration,token,now};
const record=credentialRecord(config);
let calls=0;
const fetchFn=async(input,init)=>{
 calls++;
 const u=new URL(input);assert.equal(init.redirect,'error');
 if(u.pathname.includes('oauth-protected-resource'))return Response.json({resource:url,authorization_servers:[origin],scopes_supported:['read','write']});
 if(u.pathname.includes('oauth-authorization-server')||u.pathname.includes('openid-configuration'))return Response.json({issuer:origin,authorization_endpoint:origin+'/authorize',token_endpoint:origin+'/token',response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],code_challenge_methods_supported:['S256']});
 if(u.pathname==='/token'){
  const p=new URLSearchParams(init.body);assert.equal(p.get('scope'),'read');assert.equal(p.get('grant_type'),'refresh_token');assert.equal(p.get('refresh_token'),'fixture-refresh');assert.equal(p.get('client_id'),'fixture-client');assert.equal(p.get('resource'),url);
  return Response.json({...token,access_token:'fixture-new',refresh_token:'fixture-rotated'});
 }
 throw new Error('Unexpected request');
};
assert.equal(await currentReadCredential({record,url,resourceMetadataUrl,fetchFn,now}),record);assert.equal(calls,0);
const refreshed=await currentReadCredential({record,url,resourceMetadataUrl,fetchFn,now:now+590000});
assert.equal(refreshed.accessToken,'fixture-new');assert.equal(refreshed.refreshToken,'fixture-rotated');
assert.throws(()=>credentialRecord({...config,token:{...token,scope:'read write'}}),/Unexpected/);
assert.throws(()=>credentialRecord({...config,token:{...token,refresh_token:undefined}}),/missing refresh/);
await assert.rejects(()=>currentReadCredential({record,url:origin+'/other',resourceMetadataUrl,fetchFn,now}),/binding/);
await assert.rejects(()=>currentReadCredential({record:{...record,issuer:'https://other.example'},url,resourceMetadataUrl,fetchFn,now}),/origin/);
console.log('Refresh cache, rotation, explicit scope, issuer and resource binding PASS');
