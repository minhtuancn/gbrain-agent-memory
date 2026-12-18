import {discoverOAuthServerInfo,refreshAuthorization} from '@modelcontextprotocol/sdk/client/auth.js';
const bearer=v=>typeof v==='string'&&v.length>0&&v.length<=16384&&!/\s/.test(v);
function safeUrl(input,origin){
 const u=new URL(input);if(u.protocol!=='https:'||u.origin!==origin||u.username||u.password||u.hash||u.search)throw new Error('Invalid OAuth origin');return u;
}
export function credentialRecord({url,resourceMetadataUrl,registration,token,now=Date.now()}){
 const endpoint=new URL(url),origin=endpoint.origin;safeUrl(endpoint,origin);safeUrl(resourceMetadataUrl,origin);
 const issuer=safeUrl(registration?.issuer,origin);
 if(!bearer(registration?.client_id)||registration?.client_secret||registration?.token_endpoint_auth_method&&registration.token_endpoint_auth_method!=='none'||token?.issuer&&new URL(token.issuer).href!==issuer.href)throw new Error('Unexpected OAuth registration');
 if(!bearer(token?.access_token)||!bearer(token?.refresh_token)||token.token_type?.toLowerCase()!=='bearer'||(token.scope!==undefined&&token.scope!=='read'))throw new Error('Unexpected OAuth token or missing refresh token');
 const duration=Number.isFinite(token.expires_in)&&token.expires_in>0?Math.min(token.expires_in,86400)*1000:0;
 return {version:1,url:endpoint.href,resourceMetadataUrl:new URL(resourceMetadataUrl).href,issuer:issuer.href,clientId:registration.client_id,accessToken:token.access_token,refreshToken:token.refresh_token,expiresAt:now+duration};
}
export async function currentReadCredential({record,url,resourceMetadataUrl,fetchFn=fetch,now=Date.now(),forceRefresh=false}){
 const endpoint=new URL(url),origin=endpoint.origin;safeUrl(endpoint,origin);const metadataUrl=safeUrl(resourceMetadataUrl,origin);
 if(record?.version!==1||record.url!==endpoint.href||record.resourceMetadataUrl!==metadataUrl.href||!bearer(record.clientId)||!bearer(record.accessToken)||!bearer(record.refreshToken)||!Number.isFinite(record.expiresAt))throw new Error('Credential binding mismatch');
 const issuer=safeUrl(record.issuer,origin);
 if(!forceRefresh&&record.expiresAt>now+60000)return record;
 const scopedFetch=async(input,init)=>{
  safeUrl(typeof input==='string'||input instanceof URL?input:input.url,origin);
  return fetchFn(input,{...init,redirect:'error',signal:AbortSignal.timeout(10000)});
 };
 const info=await discoverOAuthServerInfo(endpoint,{resourceMetadataUrl:metadataUrl,fetchFn:scopedFetch});
 const metadata=info.authorizationServerMetadata;
 if(new URL(info.authorizationServerUrl).href!==issuer.href||!metadata||new URL(metadata.issuer).href!==issuer.href||info.resourceMetadata?.resource!==endpoint.href)throw new Error('OAuth discovery binding mismatch');
 safeUrl(metadata.token_endpoint,origin);
 const token=await refreshAuthorization(issuer,{metadata,clientInformation:{client_id:record.clientId,token_endpoint_auth_method:'none'},refreshToken:record.refreshToken,resource:endpoint.href,fetchFn:scopedFetch,addClientAuthentication:(_headers,params)=>{params.set('client_id',record.clientId);params.set('scope','read');}});
 return credentialRecord({url,resourceMetadataUrl,registration:{client_id:record.clientId,issuer:issuer.href,token_endpoint_auth_method:'none'},token,now});
}
