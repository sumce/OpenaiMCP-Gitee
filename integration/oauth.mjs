import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createHash,randomBytes,generateKeyPairSync,sign} from "node:crypto";
import {Miniflare,createFetchMock} from "miniflare";
const origin="https://gateway.example";
const resource=origin+"/mcp";
const callback="https://chatgpt.com/connector_platform_oauth_redirect";
const bundle=await readFile(".cloudflare/output/v1/workers/default/bundle/index.js","utf8");
const fetchMock=createFetchMock();
fetchMock.disableNetConnect();
const upstream=fetchMock.get("https://api.gitee.com");
const accounts=fetchMock.get("https://gitee.com");
const cimd="https://chatgpt.com/oauth/client.json";
const {publicKey,privateKey}=generateKeyPairSync("rsa",{modulusLength:2048});
const jwk={...publicKey.export({format:"jwk"}),kid:"test-key",alg:"RS256",use:"sig"};
fetchMock.get("https://chatgpt.com").intercept({method:"GET",path:"/oauth/jwks.json"}).reply(200,JSON.stringify({keys:[jwk]}),{headers:{"content-type":"application/json"}}).persist();
fetchMock.get("https://chatgpt.com").intercept({method:"GET",path:"/oauth/client.json"}).reply(200,JSON.stringify({client_id:cimd,client_name:"ChatGPT test",redirect_uris:[callback],grant_types:["authorization_code","refresh_token"],response_types:["code"],token_endpoint_auth_method:"private_key_jwt",token_endpoint_auth_methods_supported:["none","private_key_jwt"],token_endpoint_auth_signing_alg:"RS256",jwks_uri:"https://chatgpt.com/oauth/jwks.json"}),{headers:{"content-type":"application/json"}}).persist();
const mf=new Miniflare({
  modules:[{type:"ESModule",path:"wrapper.mjs",contents:`import worker from "./bundle.mjs";
const realFetch=globalThis.fetch;
globalThis.fetch=async (url,init)=>{
  if(url==="https://api.gitee.com/mcp"&&init?.method==="POST"&&init.body){
    const m=JSON.parse(new TextDecoder().decode(init.body));
    if(m.method==="tools/list"&&typeof m.id==="string"){
      const h=new Headers(init.headers);
      if(!["test_pat_for_account_a","test_pat_for_account_b","test_pat_for_account_c"].some(p=>h.get("authorization")==="Bearer "+p))throw new Error("Invalid mock authorization");
      const tool=(name,annotations)=>({name,description:"test "+name,inputSchema:{type:"object",properties:{}},annotations:annotations??{readOnlyHint:false,destructiveHint:true,idempotentHint:false,openWorldHint:true}});
      return Response.json({jsonrpc:"2.0",id:m.id,result:{tools:[tool("list_user_repos"),tool("create_issue"),tool("future_tool"),tool("future_read",{readOnlyHint:true})]}});
    }
  }
  return realFetch(url,init);
};
export default {fetch(request,env,ctx){const allow={limit:async()=>({success:true})};return worker.fetch(request,{...env,AUTH_LIMIT:allow,MCP_LIMIT:allow},ctx);}};`},
    {type:"ESModule",path:"bundle.mjs",contents:bundle}],
  compatibilityDate:"2026-08-06",compatibilityFlags:["global_fetch_strictly_public"],
  kvNamespaces:["OAUTH_KV"],bindings:{PUBLIC_ORIGIN:origin},fetchMock,
});
const call=(p,init={})=>mf.dispatchFetch(origin+p,{redirect:"manual",...init});
async function expect(res,status){assert.equal(res.status,status,`HTTP ${res.status}: ${(await res.clone().text()).slice(0,250)}`);return res;}
async function register(redirect=callback){
  return call("/oauth/register",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({client_name:"ChatGPT test",redirect_uris:[redirect],grant_types:["authorization_code","refresh_token"],response_types:["code"],token_endpoint_auth_method:"none"})});
}
async function authorize(pat,useCimd=false,write=false,signed=false,dynamic=false){
  const client=useCimd?{client_id:cimd}:await (await expect(await register(),201)).json();
  const verifier=randomBytes(32).toString("base64url");
  const challenge=createHash("sha256").update(verifier).digest("base64url");
  const params=new URLSearchParams({response_type:"code",client_id:client.client_id,redirect_uri:callback,resource,scope:"mcp:access",state:"test-state",code_challenge:challenge,code_challenge_method:"S256"});
  const page=await expect(await call("/authorize?"+params),200);
  assert.equal(page.headers.get("referrer-policy"),"strict-origin");
  assert.match(page.headers.get("content-security-policy"),/form-action 'self' https:\/\/chatgpt\.com/);
  const cookie=page.headers.getSetCookie().map(c=>c.split(";")[0]).join("; ");
  const html=await page.text();
  const handle=html.match(/name="handle" value="([^"]+)"/)?.[1];
  const recovery=html.match(/name="recovery" value="([a-f0-9]{64})"/)?.[1];
  assert.ok(handle&&recovery&&cookie,"Consent must be bound to browser");
  const form=new URLSearchParams({handle,recovery,pat,accept:"yes",decision:"approve",...(write?{write:"yes"}:{}),...(dynamic?{dynamic_write:"yes"}:{})});
  const headers={"content-type":"application/x-www-form-urlencoded",origin,cookie};
  const bad=await expect(await call("/authorize",{method:"POST",headers:{...headers,origin:"null"},body:form.toString()}),403);
  assert.match(await bad.text(),/AUTH_ORIGIN/);
  const response=await expect(await call("/authorize",{method:"POST",headers,body:form.toString()}),302);
  const redirect=new URL(response.headers.get("location"));
  assert.equal(redirect.origin,"https://chatgpt.com");assert.equal(redirect.searchParams.get("state"),"test-state");
  assert.equal(redirect.searchParams.get("iss"),origin);
  const tokenBody=new URLSearchParams({grant_type:"authorization_code",client_id:client.client_id,code:redirect.searchParams.get("code"),redirect_uri:callback,code_verifier:verifier,resource});
  if(signed){
    const now=Math.floor(Date.now()/1000);const b64=x=>Buffer.from(JSON.stringify(x)).toString("base64url");
    const unsigned=b64({alg:"RS256",kid:"test-key",typ:"JWT"})+"."+b64({iss:cimd,sub:cimd,aud:origin+"/oauth/token",iat:now,exp:now+120,jti:randomBytes(16).toString("hex")});
    tokenBody.delete("client_id");tokenBody.set("client_assertion_type","urn:ietf:params:oauth:client-assertion-type:jwt-bearer");tokenBody.set("client_assertion",unsigned+"."+sign("RSA-SHA256",Buffer.from(unsigned),privateKey).toString("base64url"));
  }
  const token=await (await expect(await call("/oauth/token",{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body:tokenBody.toString()}),200)).json();
  assert.ok(token.access_token);
  return {access:token.access_token,recovery};
}
try{
  await expect(await call("/health"),200);
  const meta=await (await expect(await call("/.well-known/oauth-authorization-server"),200)).json();
  assert.equal(meta.client_id_metadata_document_supported,true);assert.ok(meta.token_endpoint_auth_methods_supported.includes("none"));assert.ok(meta.token_endpoint_auth_methods_supported.includes("private_key_jwt"));assert.equal(meta.issuer,origin);assert.equal(meta.registration_endpoint,origin+"/oauth/register");
  const protectedMeta=await (await expect(await call("/.well-known/oauth-protected-resource/mcp"),200)).json();
  assert.equal(protectedMeta.resource,resource);assert.deepEqual(protectedMeta.authorization_servers,[origin]);
  const unauthorized=await expect(await call("/mcp"),401);
  assert.match(unauthorized.headers.get("www-authenticate")||"",/resource_metadata/);
  await expect(await register("https://chatgpt.com.evil.example/connector_platform_oauth_redirect"),400);
  const a=await authorize("test_pat_for_account_a"), b=await authorize("test_pat_for_account_b",true,true);
  const c=await authorize("test_pat_for_account_c",true,true,true,true);
  assert.notEqual(c.access,b.access);assert.notEqual(a.access,b.access);
  const send=(access,session,msg={jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"list_user_repos",arguments:{}}})=>call("/mcp",{method:"POST",headers:{authorization:"Bearer "+access,"content-type":"application/json",accept:"application/json, text/event-stream",...(session?{"mcp-session-id":session}:{})},body:JSON.stringify(msg)});
  upstream.intercept({method:"POST",path:"/mcp",headers:{authorization:"Bearer test_pat_for_account_a"}}).reply(200,'{"owner":"A"}',{headers:{"content-type":"application/json","mcp-session-id":"session-a"}});
  const ar=await expect(await send(a.access),200);assert.deepEqual(await ar.json(),{owner:"A"});
  const session=ar.headers.get("mcp-session-id");assert.ok(session&&session!=="session-a");
  await expect(await send(b.access,session),404);
  upstream.intercept({method:"POST",path:"/mcp",headers:{authorization:"Bearer test_pat_for_account_b"}}).reply(200,'{"owner":"B"}',{headers:{"content-type":"application/json"}});
  assert.deepEqual(await (await expect(await send(b.access),200)).json(),{owner:"B"});
  const tool=(name)=>({name,description:"test "+name,inputSchema:{type:"object",properties:{}},annotations:{readOnlyHint:false,destructiveHint:true,idempotentHint:false,openWorldHint:true}});
  const catalog={jsonrpc:"2.0",id:2,result:{tools:[tool("list_user_repos"),tool("create_issue"),tool("unreviewed"),tool("gateway_get_profile")]}};
  upstream.intercept({method:"POST",path:"/mcp",headers:{authorization:"Bearer test_pat_for_account_a"}}).reply(200,JSON.stringify(catalog),{headers:{"content-type":"application/json"}});
  const listed=await (await expect(await send(a.access,null,{jsonrpc:"2.0",id:2,method:"tools/list"}),200)).json();
  assert.deepEqual(listed.result.tools.map(t=>t.name),["list_user_repos","get_file_content","gateway_get_profile","list_repo_branches"]);assert.equal(listed.result.tools[0].annotations.readOnlyHint,true);
  const write={jsonrpc:"2.0",id:3,method:"tools/call",params:{name:"create_issue",arguments:{}}};
  assert.equal((await (await expect(await send(a.access,null,write),200)).json()).error.code,-32602);
  upstream.intercept({method:"POST",path:"/mcp",headers:{authorization:"Bearer test_pat_for_account_b"}}).reply(200,'{"allowed":true}',{headers:{"content-type":"application/json"}});
  assert.deepEqual(await (await expect(await send(b.access,null,write),200)).json(),{allowed:true});
  accounts.intercept({method:"GET",path:"/api/v5/user",headers:{authorization:"Bearer test_pat_for_account_a"}}).reply(200,JSON.stringify({id:101,login:"alice",name:"Alice"}),{headers:{"content-type":"application/json"}});
  const profileReq={jsonrpc:"2.0",id:4,method:"tools/call",params:{name:"gateway_get_profile",arguments:{}}};
  const profile=(await (await expect(await send(a.access,null,profileReq),200)).json()).result;
  assert.equal(profile.structuredContent.nickname,"alice");assert.ok(profile.structuredContent.id.startsWith("gitee_"));
  const fileReq={jsonrpc:"2.0",id:5,method:"tools/call",params:{name:"get_file_content",arguments:{owner:"alice",repo:"test",path:"README.md",ref:"main"}}};
  const sample="# Hello 世界\n";
  accounts.intercept({method:"GET",path:"/api/v5/repos/alice/test/contents/README.md?ref=main",headers:{authorization:"Bearer test_pat_for_account_a"}}).reply(200,JSON.stringify({type:"file",encoding:"base64",content:Buffer.from(sample).toString("base64"),size:Buffer.byteLength(sample)}),{headers:{"content-type":"application/json"}});
  const read=(await (await expect(await send(a.access,null,fileReq),200)).json()).result;
  assert.equal(read.structuredContent.file_content,sample);assert.equal(read.content[0].text,sample);
  await expect(await send(b.access,session,fileReq),404);
  const future={jsonrpc:"2.0",id:99,method:"tools/call",params:{name:"future_tool",arguments:{}}};
  assert.equal((await (await expect(await send(a.access,null,future),200)).json()).error.code,-32602);
  assert.equal((await (await expect(await send(b.access,null,future),200)).json()).error.code,-32602);
  upstream.intercept({method:"POST",path:"/mcp",headers:{authorization:"Bearer test_pat_for_account_c"}}).reply(200,'{"future":true}',{headers:{"content-type":"application/json"}});
  assert.deepEqual(await (await expect(await send(c.access,null,future),200)).json(),{future:true});
  const branchReq={jsonrpc:"2.0",id:6,method:"tools/call",params:{name:"create_branch",arguments:{owner:"alice",repo:"test",branch_name:"fix/bug",refs:"main"}}};
  assert.equal((await (await expect(await send(a.access,null,branchReq),200)).json()).error.code,-32602);
  accounts.intercept({method:"POST",path:"/api/v5/repos/alice/test/branches",headers:{authorization:"Bearer test_pat_for_account_b"}}).reply(201,JSON.stringify({name:"fix/bug",commit:{sha:"a".repeat(40)}}),{headers:{"content-type":"application/json"}});
  assert.equal((await (await expect(await send(b.access,null,branchReq),200)).json()).result.structuredContent.created,true);
  await expect(await call("/revoke",{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded",origin},body:new URLSearchParams({code:a.recovery}).toString()}),200);
  await expect(await send(a.access),401);
  upstream.intercept({method:"POST",path:"/mcp",headers:{authorization:"Bearer test_pat_for_account_b"}}).reply(200,'{"owner":"B"}');
  await expect(await send(b.access),200);
  console.log("PASS: worker OAuth discovery, DCR, CIMD public and signed JWT, tool governance, profile, browser-bound consent, PKCE token exchange, two mock accounts, session isolation and revocation");
}finally{await mf.dispose();await fetchMock.close();}
