import { test } from "node:test";
import assert from "node:assert/strict";
import { proxyMcp, validRedirect, configured, equalSecret, grantEpoch, escapeHtml, boundedBody, UPSTREAM } from "../src/core.mjs";

const base = "https://gateway.example/mcp";
const secret = "a".repeat(64);
const env = { PUBLIC_ORIGIN: "https://gateway.example", CHATGPT_REDIRECT_URI: "https://chatgpt.com/connector_platform_oauth_redirect", GITEE_PAT: "mock-pat", OWNER_SECRET: secret };
test("configuration fails closed", () => {
  assert.equal(configured(env), true);
  for (const bad of [{ OWNER_SECRET: "password" }, { GITEE_PAT: "" }, { PUBLIC_ORIGIN: "http://gateway.example" }, { CHATGPT_REDIRECT_URI: "https://evil.example" }])
    assert.equal(configured({ ...env, ...bad }), false);
});
test("callback allowlist rejects lookalikes and query injection", () => {
  assert.equal(validRedirect(env.CHATGPT_REDIRECT_URI), true);
  assert.equal(validRedirect("https://chatgpt.com/connector/oauth/abc-123"), true);
  for (const bad of ["https://chatgpt.com.evil.example/connector_platform_oauth_redirect", "https://evil.example", env.CHATGPT_REDIRECT_URI+"?next=evil", "https://chatgpt.com@evil.example/connector_platform_oauth_redirect"])
    assert.equal(validRedirect(bad), false);
});
test("secret comparison and epoch rotation", async () => {
  assert.equal(await equalSecret(secret, secret), true);
  assert.equal(await equalSecret(secret, "b".repeat(64)), false);
  assert.notEqual(await grantEpoch(secret), await grantEpoch("b".repeat(64)));
  assert.equal(escapeHtml("<script>"), "&#60;script&#62;");
});
test("proxy replaces credentials, preserves protocol and strips headers", async () => {
  const req = new Request(base, {method:"POST", headers:{"content-type":"application/json","authorization":"Bearer oauth","cookie":"private","mcp-session-id":"abc","mcp-protocol-version":"2025-11-25"},body:'{"jsonrpc":"2.0","id":1,"method":"tools/list"}'});
  const res = await proxyMcp(req, "mock-pat", async (url, init) => {
    assert.equal(url, UPSTREAM);
    assert.equal(init.redirect, "manual");
    assert.equal(init.headers.get("authorization"), "Bearer mock-pat");
    assert.equal(init.headers.get("cookie"), null);
    assert.equal(init.headers.get("mcp-session-id"), "abc");
    assert.equal(init.headers.get("mcp-protocol-version"), "2025-11-25");
    assert.match(new TextDecoder().decode(init.body), /tools\/list/);
    return new Response("event: message\ndata: {}\n\n", {headers:{"content-type":"text/event-stream","mcp-session-id":"abc","set-cookie":"bad=1","www-authenticate":"Bearer upstream"}});
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("set-cookie"), null);
  assert.equal(res.headers.get("www-authenticate"), null);
  assert.equal(res.headers.get("mcp-session-id"), "abc");
  assert.match(await res.text(), /event: message/);
});
test("upstream failures are sanitized and redirects never followed", async () => {
  for (const status of [301, 302, 401, 403, 500]) {
    const res = await proxyMcp(new Request(base), "mock-pat", async () => new Response("secret", {status, headers:{location:"https://evil.example"}}));
    assert.equal(res.status, 502);
    assert.equal(res.headers.get("location"), null);
    assert.doesNotMatch(await res.text(), /secret/);
  }
});
test("unexpected paths, queries, methods and content types never reach Gitee", async () => {
  const fail = () => { throw new Error("should not fetch"); };
  for (const [req, status] of [[new Request(base+"/other"),404],[new Request(base+"?url=evil"),404],[new Request(base,{method:"PUT"}),405],[new Request(base,{method:"POST",body:"not json"}),415]])
    assert.equal((await proxyMcp(req,"mock",fail)).status,status);
});
test("GET, DELETE, 202 and session headers", async () => {
  for (const method of ["GET","DELETE"]) {
    const res = await proxyMcp(new Request(base,{method,headers:{"last-event-id":"42","mcp-session-id":"abc"}}),"mock",async (_,init)=>{
      assert.equal(init.method,method); assert.equal(init.headers.get("last-event-id"),"42"); assert.equal(init.body,undefined);
      return new Response(null,{status:202});
    });
    assert.equal(res.status,202);
  }
});
test("body bounds actual and declared bytes", async () => {
  assert.equal(await boundedBody(new Request(base,{method:"POST",body:"12345"}),4),null);
  assert.equal(await boundedBody(new Request(base,{method:"POST",headers:{"content-length":"100"},body:"1"}),4),null);
  assert.equal((await boundedBody(new Request(base,{method:"POST",body:"1234"}),4)).length,4);
});
