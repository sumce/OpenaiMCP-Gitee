import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { configured, reply, SCOPE, boundedBody, validRedirect } from "./core.mjs";
import { governedMcp } from "./governance.mjs";
import { allowedClientId, allowedTokenClient } from "./client.mjs";
import { rateGuard } from "./limits.mjs";
import { randomCode, validCode, validPat, newGrant, forwardGrant, revokeConnection, GRANT_TTL } from "./grant.mjs";

import {preferences,formPreferences,home,privacy,terms,revokePage,consentPage,errorPage,VERSION} from "./ui.mjs";

async function formData(request,env){
  if(request.headers.get("origin")!==env.PUBLIC_ORIGIN) throw new Error("Invalid origin");
  if(!/^application\/x-www-form-urlencoded(?:;|$)/i.test(request.headers.get("content-type")||"")) throw new Error("Invalid form");
  const bytes=await boundedBody(request,8192);if(!bytes)throw new Error("Too large");
  return new URLSearchParams(new TextDecoder().decode(bytes));
}
function allowedAuth(auth){return allowedClientId(auth.clientId)&&validRedirect(auth.redirectUri)&&auth.codeChallengeMethod==="S256";}
const defaultHandler={async fetch(request,env){
  const {pathname}=new URL(request.url);
  const oauth=env.OAUTH_PROVIDER;
  let p=preferences(request);
  try{
    if(request.method==="GET"){
      if(pathname==="/health")return reply(200,"OpenaiMCP-Gitee "+VERSION);
      if(pathname==="/")return home(p,env.PUBLIC_ORIGIN);
      if(pathname==="/privacy")return privacy(p);
      if(pathname==="/terms")return terms(p);
      if(pathname==="/revoke")return revokePage(p);
      if(pathname!=="/authorize")return errorPage(p,404,"NOT_FOUND");
      if(!allowedClientId(new URL(request.url).searchParams.get("client_id")))return errorPage(p,400,"AUTH_CLIENT");
      const auth=await oauth.parseAuthRequest(request);
      if(!allowedAuth(auth))return errorPage(p,400,"AUTH_CALLBACK");
      const details=await oauth.describeConsent(auth);
      const consent=await oauth.beginConsent(auth);
      const code=randomCode();
      return consentPage(p,{clientName:details.clientName,redirectUri:auth.redirectUri,handle:consent.handle,recovery:code,headers:consent.headers});
    }
    if(request.method!=="POST")return reply(405,"Method not allowed");
    if(pathname!=="/authorize"&&pathname!=="/revoke")return reply(404,"Not found");
    if(request.headers.get("origin")!==env.PUBLIC_ORIGIN)return errorPage(p,403,pathname==="/revoke"?"REVOKE_ORIGIN":"AUTH_ORIGIN");
    const form=await formData(request,env);
    p=formPreferences(p,form);
    if(pathname==="/revoke"){
      if(!validCode(form.get("code")))return errorPage(p,400,"REVOKE_CODE");
      await revokeConnection(form.get("code"),env);
      return revokePage(p,true);
    }
    const handle=form.get("handle")||"";
    if(form.get("decision")==="deny"){
      const denied=await oauth.denyConsent(request,handle);
      return new Response(null,{status:302,headers:denied.headers});
    }
    const pat=form.get("pat"), code=form.get("recovery");
    if(form.get("decision")!=="approve"||form.get("accept")!=="yes"||!validPat(pat)||!validCode(code))return errorPage(p,400,"AUTH_FIELDS");
    const approved=await oauth.approveConsent(request,handle,{scope:[SCOPE]});
    if(!allowedAuth(approved.request))return errorPage(p,400,"AUTH_CALLBACK");
    const props=await newGrant(pat,code);
    props.allowWrite=form.get("write")==="yes";
    props.dynamicWrite=props.allowWrite&&form.get("dynamic_write")==="yes";
    // No plaintext credential is written by this app to KV. Provider encrypts props per grant.
    if(await env.OAUTH_KV.get("revoked:v2:"+props.userId))return errorPage(p,400,"AUTH_REVOKED");
    const {redirectTo}=await oauth.completeAuthorization({request:approved.request,userId:props.userId,metadata:{version:2},scope:[SCOPE],props,revokeExistingGrants:false});
    approved.headers.set("location",redirectTo);approved.headers.set("cache-control","no-store");
    return new Response(null,{status:302,headers:approved.headers});
  }catch{return errorPage(p,400,pathname==="/revoke"?"REVOKE_FAILED":request.method==="GET"?"AUTH_START":"AUTH_CONSENT");}
}};
const apiHandler={async fetch(request,env,ctx){
  const origin=request.headers.get("origin");
  if(origin&&origin!=="https://chatgpt.com"&&origin!==env.PUBLIC_ORIGIN)return reply(403,"Invalid MCP origin");
  const limited=await rateGuard(env.MCP_LIMIT,ctx.props?.userId||"invalid");
  if(limited)return limited;
  return governedMcp(request,ctx.props,env.OAUTH_KV,env.PUBLIC_ORIGIN);
}};
export default {async fetch(request,env,ctx){
  if(!configured(env))return reply(503,"Gateway not configured");
  const url=new URL(request.url);
  if(url.origin!==env.PUBLIC_ORIGIN)return reply(404,"Unknown origin");
  if(["/authorize","/oauth/token","/oauth/register","/revoke"].includes(url.pathname)){
    const ip=request.headers.get("cf-connecting-ip")||"unknown";
    const limited=await rateGuard(env.AUTH_LIMIT,ip);
    if(limited)return limited;
  }
  if(url.pathname==="/oauth/token"&&request.method==="POST"){
    try{
      const bytes=await boundedBody(request.clone(),65536);
      if(!bytes)return reply(413,"Token request too large");
      const body=new URLSearchParams(new TextDecoder().decode(bytes));
      if(!allowedTokenClient(body,request.headers.get("authorization")))return reply(400,"Unsupported client identity");
    }catch{return reply(400,"Invalid token request");}
  }
  // Restrict dynamic registration to ChatGPT's official redirect URI shapes.
  if(url.pathname==="/oauth/register"&&request.method==="POST"){
    try{
      const body=await boundedBody(request.clone(),16384);
      if(!body)return reply(413,"Registration too large");
      const meta=JSON.parse(new TextDecoder().decode(body));
      if(meta.jwks||meta.jwks_uri||meta.token_endpoint_auth_method&&!["none","client_secret_basic","client_secret_post"].includes(meta.token_endpoint_auth_method))return reply(400,"Unsupported DCR authentication method");
      if(!Array.isArray(meta.redirect_uris)||!meta.redirect_uris.length||meta.redirect_uris.length>5||!meta.redirect_uris.every(validRedirect))return reply(400,"Unsupported redirect URI");
    }catch{return reply(400,"Invalid client registration");}
  }
  const provider=new OAuthProvider({clientIdMetadataDocumentEnabled:true,apiRoute:"/mcp",apiHandler,defaultHandler,authorizeEndpoint:"/authorize",tokenEndpoint:"/oauth/token",clientRegistrationEndpoint:"/oauth/register",scopesSupported:[SCOPE],requiredScopes:[SCOPE],accessTokenTTL:900,refreshTokenTTL:GRANT_TTL,resourceMetadata:{resource:env.PUBLIC_ORIGIN+"/mcp",authorization_servers:[env.PUBLIC_ORIGIN],resource_documentation:env.PUBLIC_ORIGIN+"/",resource_policy_uri:env.PUBLIC_ORIGIN+"/privacy",resource_tos_uri:env.PUBLIC_ORIGIN+"/terms"}});
  return provider.fetch(request,env,ctx);
}};
