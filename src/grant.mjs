import { digest, reply, proxyMcp } from "./core.mjs";

export const GRANT_TTL = 30 * 24 * 60 * 60;
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
export const randomCode = () => hex(crypto.getRandomValues(new Uint8Array(32)));
export const validCode = s => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
export const validPat = s => typeof s === "string" && /^[A-Za-z0-9._~+\/=\-]{16,256}$/.test(s);
export async function userIdFor(code) {
  if (!validCode(code)) throw new Error("Invalid recovery code");
  return hex(await digest("revoke:v2:" + code));
}
export async function newGrant(pat, code, now = Date.now()) {
  if (!validPat(pat)) throw new Error("Invalid PAT");
  return { version: 2, userId: await userIdFor(code), pat, sessionKey: randomCode(), expiresAt: now + GRANT_TTL * 1000 };
}
export async function activeGrant(props, kv, now = Date.now()) {
  return props?.version === 2 && validCode(props.userId) && validCode(props.sessionKey) &&
    validPat(props.pat) && Number.isSafeInteger(props.expiresAt) && props.expiresAt > now &&
    !(await kv.get("revoked:v2:" + props.userId));
}
const b64 = x => btoa(String.fromCharCode(...x)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const unb64 = x => Uint8Array.from(atob(x.replace(/-/g,"+").replace(/_/g,"/")), c=>c.charCodeAt(0));
async function keyFor(hexKey) {
  return crypto.subtle.importKey("raw", Uint8Array.from(hexKey.match(/../g), x=>parseInt(x,16)), "AES-GCM",false,["encrypt","decrypt"]);
}
export async function sealSession(id, secret) {
  if (typeof id !== "string" || id.length > 1024 || !/^[\x21-\x7e]+$/.test(id)) throw new Error("Invalid upstream session");
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const data=await crypto.subtle.encrypt({name:"AES-GCM",iv},await keyFor(secret),new TextEncoder().encode(id));
  return b64(new Uint8Array([...iv,...new Uint8Array(data)]));
}
export async function openSession(id, secret) {
  if (!/^[A-Za-z0-9_-]{38,1500}$/.test(id)) throw new Error("Invalid session");
  const bytes=unb64(id);
  const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:bytes.slice(0,12)},await keyFor(secret),bytes.slice(12));
  return new TextDecoder().decode(plain);
}
export async function forwardGrant(request, grant, kv, fetcher=fetch) {
  if (!await activeGrant(grant,kv)) return reply(401,"Authorization expired or revoked",{ "www-authenticate": 'Bearer error="invalid_token"' });
  const headers=new Headers(request.headers);
  const incoming=headers.get("mcp-session-id");
  if (incoming !== null) {
    try { headers.set("mcp-session-id",await openSession(incoming,grant.sessionKey)); }
    catch { return reply(404,"Unknown MCP session"); }
  }
  const response=await proxyMcp(new Request(request,{headers}),grant.pat,fetcher);
  const result=new Headers(response.headers);
  const session=result.get("mcp-session-id");
  if (session !== null) {
    try { result.set("mcp-session-id",await sealSession(session,grant.sessionKey)); }
    catch { await response.body?.cancel(); return reply(502,"Invalid upstream session"); }
  }
  return new Response(response.body,{status:response.status,headers:result});
}
export async function revokeConnection(code, env) {
  const id=await userIdFor(code);
  // Tombstone denies subsequent requests even when an OAuth grant cleanup is incomplete.
  await env.OAUTH_KV.put("revoked:v2:"+id,"1",{expirationTtl:GRANT_TTL+86400});
  let cursor;
  do {
    const page=await env.OAUTH_PROVIDER.listUserGrants(id,{limit:20,cursor});
    for (const item of page.items) await env.OAUTH_PROVIDER.revokeGrant(item.id,id);
    cursor=page.cursor;
  } while(cursor);
}
