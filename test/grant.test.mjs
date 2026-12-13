import {test} from "node:test";
import assert from "node:assert/strict";
import {newGrant,randomCode,userIdFor,activeGrant,forwardGrant,sealSession,openSession,revokeConnection,GRANT_TTL} from "../src/grant.mjs";
const patA="mock_pat_A_123456789",patB="mock_pat_B_123456789";
const kv={get:async()=>null};
const request=(session)=>new Request("https://gateway.example/mcp",{method:"GET",headers:session?{"mcp-session-id":session}:{}});
test("independent grants, legacy grants rejected",async()=>{
  const a=await newGrant(patA,randomCode()),b=await newGrant(patB,randomCode());
  assert.notEqual(a.userId,b.userId);assert.notEqual(a.sessionKey,b.sessionKey);
  assert.equal(await activeGrant(a,kv),true);
  assert.equal(await activeGrant({epoch:"old"},kv),false);
  assert.equal(await activeGrant(a,kv,a.expiresAt),false);
});
test("each user receives only own upstream credential",async()=>{
  const a=await newGrant(patA,randomCode()),b=await newGrant(patB,randomCode());
  await Promise.all([a,b].map(g=>forwardGrant(request(),g,kv,async(_,init)=>{
    assert.equal(init.headers.get("authorization"),"Bearer "+g.pat);
    return new Response("ok");
  })));
});
test("session IDs are opaque and grant-bound",async()=>{
  const a=await newGrant(patA,randomCode()),b=await newGrant(patB,randomCode());
  const r=await forwardGrant(request(),a,kv,async()=>new Response("ok",{headers:{"mcp-session-id":"upstream-A"}}));
  const session=r.headers.get("mcp-session-id");assert.notEqual(session,"upstream-A");
  assert.equal(await openSession(session,a.sessionKey),"upstream-A");
  await assert.rejects(openSession(session,b.sessionKey));
  const denied=await forwardGrant(request(session),b,kv,()=>{assert.fail("cross-grant request forwarded");});
  assert.equal(denied.status,404);
  await forwardGrant(request(session),a,kv,async(_,init)=>{assert.equal(init.headers.get("mcp-session-id"),"upstream-A");return new Response("ok");});
});
test("revocation is connection-specific",async()=>{
  const code=randomCode(),a=await newGrant(patA,code),b=await newGrant(patB,randomCode());
  const map=new Map();const revoked=[];
  const env={OAUTH_KV:{get:async k=>map.get(k),put:async(k,v,o)=>{assert.ok(o.expirationTtl>GRANT_TTL);map.set(k,v);}},OAUTH_PROVIDER:{listUserGrants:async id=>{assert.equal(id,a.userId);return {items:[{id:"grantA"}]};},revokeGrant:async(id,user)=>revoked.push([id,user])}};
  await revokeConnection(code,env);assert.deepEqual(revoked,[["grantA",a.userId]]);
  assert.equal(await activeGrant(a,env.OAUTH_KV),false);
  assert.equal(await activeGrant(b,env.OAUTH_KV),true);
  assert.equal((await forwardGrant(request(),a,env.OAUTH_KV,()=>assert.fail("revoked"))).status,401);
});
test("reject malformed credentials and recovery code",async()=>{
  await assert.rejects(newGrant("invalid\r\nheader",randomCode()));
  await assert.rejects(userIdFor("guess"));
});
test("tampered sessions fail authentication",async()=>{
  const g=await newGrant(patA,randomCode()),s=await sealSession("session",g.sessionKey);
  await assert.rejects(openSession((s[0]==="a"?"b":"a")+s.slice(1),g.sessionKey));
});
