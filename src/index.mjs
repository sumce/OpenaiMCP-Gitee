import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { configured, escapeHtml, reply, SCOPE, boundedBody, validRedirect } from "./core.mjs";
import { governedMcp } from "./governance.mjs";
import { allowedClientId, allowedTokenClient } from "./client.mjs";
import { rateGuard } from "./limits.mjs";
import { randomCode, validCode, validPat, newGrant, forwardGrant, revokeConnection, GRANT_TTL } from "./grant.mjs";

const securityHeaders = {
  "content-type":"text/html; charset=utf-8","cache-control":"no-store",
  "referrer-policy":"strict-origin","x-content-type-options":"nosniff",
  "content-security-policy":"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};
function page(title, content, extra, allowCallback = false) {
  const headers=new Headers(extra);
  for(const [k,v] of Object.entries(securityHeaders)) headers.set(k,v);
  if(allowCallback) headers.set("content-security-policy",securityHeaders["content-security-policy"].replace("form-action 'self'","form-action 'self' https://chatgpt.com"));
  return new Response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>:root{color-scheme:light dark}body{font:16px system-ui,sans-serif;max-width:36rem;margin:7vh auto;padding:24px;line-height:1.65}input,button{font:inherit;border:1px solid #888;border-radius:8px;padding:12px;margin:8px 0}input:not([type=checkbox]){width:100%;box-sizing:border-box}button{cursor:pointer}code{overflow-wrap:anywhere}small{opacity:.8}a{color:inherit}footer{border-top:1px solid #888;margin-top:24px;padding-top:16px}</style><h1>${title}</h1>${content}<footer><a href="/">Home</a> · <a href="/privacy">Privacy 隐私</a> · <a href="/terms">Terms 条款</a> · <a href="/revoke">Revoke 撤销</a><p><small>Independent open-source gateway · UNSIAO · Not affiliated with Gitee or OpenAI.</small></p></footer></html>`,{headers});
}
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
  try{
    if(request.method==="GET"){
      if(pathname==="/health")return reply(200,"OpenaiMCP-Gitee 0.4.0");
      if(pathname==="/")return page("OpenaiMCP-Gitee","<p>独立的 Gitee MCP 网关 / Independent Gitee MCP gateway.</p><p>在支持自定义 MCP 的 ChatGPT 中添加此服务：<code>"+escapeHtml(env.PUBLIC_ORIGIN)+"/mcp</code>，选择 OAuth + CIMD 或 DCR。每位用户使用自己的最小权限 PAT，无共享账号。</p><p><a href='https://gitee.com/profile/personal_access_tokens'>Gitee PAT settings</a></p>");
      if(pathname==="/privacy")return page("隐私政策 / Privacy notice","<p>本服务接收你主动提供的 Gitee PAT，以在你授权时向 Gitee 官方 MCP 转发请求。PAT 由 OAuth Provider 加密保存在 Cloudflare KV 的授权属性中，仅在授权请求中解密使用。运营者及其基础设施具有处理数据的能力；不要使用不信任的实例。</p><p>We process MCP requests, responses, credentials and OAuth connection metadata to provide the service. This is not a zero-knowledge service. Gitee and ChatGPT process data under their own policies. No intentional request-body logging or sale of credentials. Grants expire within 30 days. Revoke a connection using its recovery code or revoke the PAT directly in Gitee. Infrastructure may retain operational records according to its policies.</p><p>联系 / Contact: <a href='https://github.com/sumce/OpenaiMCP-Gitee/issues'>GitHub Issues (never post secrets)</a>.</p>");
      if(pathname==="/terms")return page("服务条款 / Terms","<p>仅授权你有权访问的 Gitee 资源。不要进行滥用、攻击或违反 Gitee、OpenAI、Cloudflare 条款的操作。服务按现状提供，可能中断或限制访问。写入和删除权限取决于你的 PAT，请使用最小权限并检查 ChatGPT 操作。</p><p>Use only authorized resources. The service is provided as-is, without a guarantee of uptime. You are responsible for reviewing write/delete operations and revoking credentials when no longer needed.</p>");
      if(pathname==="/revoke")return page("撤销授权 / Revoke","<p>输入连接时保存的独立撤销码。也可以直接在 Gitee 撤销 PAT。KV 跨地区同步可能存在短暂延迟。</p><form method='post' action='/revoke'><label>Recovery code<input name='code' type='password' required maxlength='64' autocomplete='off'></label><button>Revoke / 撤销</button></form>");
      if(pathname!=="/authorize")return reply(404,"Not found");
      if(!allowedClientId(new URL(request.url).searchParams.get("client_id")))return reply(400,"Unsupported client ID");
      const auth=await oauth.parseAuthRequest(request);
      if(!allowedAuth(auth))return reply(400,"Unapproved callback or missing S256 PKCE");
      const details=await oauth.describeConsent(auth);
      const consent=await oauth.beginConsent(auth);
      const code=randomCode();
      return page("连接 Gitee / Connect Gitee",`<p>客户端 / Client: ${escapeHtml(details.clientName)}</p><p>回调 / Callback: ${escapeHtml(auth.redirectUri)}</p><p>使用你自己的最小权限 PAT。ChatGPT 可能调用令牌允许的写入及删除操作。仅在你主动发起连接时继续。</p><p><a href="https://gitee.com/profile/personal_access_tokens">创建 PAT / Create token</a></p><form method="post" action="/authorize"><input type="hidden" name="handle" value="${escapeHtml(consent.handle)}"><label>Gitee PAT<input type="password" name="pat" maxlength="256" required autocomplete="off"></label><p><label><input type="checkbox" name="write" value="yes"> 允许现有写入操作（创建、修改、合并；默认仅允许读取） / Allow existing write operations</label></p><p><label><input type="checkbox" name="dynamic_write" value="yes"> 同时授权当前及未来新增的 Gitee MCP 工具（包括未知风险、写入和删除操作；须同时勾选写入授权） / Also allow current and future upstream tools, including unknown-risk, write and delete actions (requires write consent above).</label></p><p><strong>请保存独立撤销码 / Save your recovery code:</strong></p><input readonly name="recovery" value="${code}" autocomplete="off"><p><label><input type="checkbox" name="accept" value="yes" required> 已保存撤销码，并同意隐私政策、条款和上述授权 / I agree and saved the code.</label></p><button name="decision" value="approve">授权 / Connect</button><button name="decision" value="deny" formnovalidate>取消 / Cancel</button></form>`,consent.headers,true);
    }
    if(request.method!=="POST")return reply(405,"Method not allowed");
    if(pathname!=="/authorize"&&pathname!=="/revoke")return reply(404,"Not found");
    if(request.headers.get("origin")!==env.PUBLIC_ORIGIN)return reply(403,"AUTH_ORIGIN: Reopen the authorization page in a regular browser tab and submit again from this site.");
    const form=await formData(request,env);
    if(pathname==="/revoke"){
      if(!validCode(form.get("code")))return reply(400,"Invalid recovery code");
      await revokeConnection(form.get("code"),env);
      return page("撤销请求已处理 / Revocation processed","<p>如该撤销码对应有效连接，授权已被标记撤销。建议同时在 Gitee 撤销 PAT；KV 传播可能存在延迟。</p>");
    }
    const handle=form.get("handle")||"";
    if(form.get("decision")==="deny"){
      const denied=await oauth.denyConsent(request,handle);
      return new Response(null,{status:302,headers:denied.headers});
    }
    const pat=form.get("pat"), code=form.get("recovery");
    if(form.get("decision")!=="approve"||form.get("accept")!=="yes"||!validPat(pat)||!validCode(code))return reply(400,"Invalid consent or credential format. Restart from ChatGPT.");
    const approved=await oauth.approveConsent(request,handle,{scope:[SCOPE]});
    if(!allowedAuth(approved.request))return reply(400,"Unapproved authorization");
    const props=await newGrant(pat,code);
    props.allowWrite=form.get("write")==="yes";
    props.dynamicWrite=props.allowWrite&&form.get("dynamic_write")==="yes";
    // No plaintext credential is written by this app to KV. Provider encrypts props per grant.
    if(await env.OAUTH_KV.get("revoked:v2:"+props.userId))return reply(400,"Recovery code already revoked");
    const {redirectTo}=await oauth.completeAuthorization({request:approved.request,userId:props.userId,metadata:{version:2},scope:[SCOPE],props,revokeExistingGrants:false});
    approved.headers.set("location",redirectTo);approved.headers.set("cache-control","no-store");
    return new Response(null,{status:302,headers:approved.headers});
  }catch{return reply(400,request.method==="GET"?"AUTH_START: Authorization request invalid or expired. Restart from ChatGPT.":"AUTH_CONSENT: Authorization session invalid or expired. Restart from ChatGPT and use the new page.");}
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
