import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { configured, equalSecret, escapeHtml, grantEpoch, proxyMcp, reply, SCOPE, boundedBody } from "./core.mjs";

const defaultHandler = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/" || url.pathname === "/health")
      return request.method === "GET" ? reply(200, "OpenaiMCP-Gitee") : reply(405, "Method not allowed");
    if (url.pathname !== "/authorize") return reply(404, "Not found");
    const oauth = env.OAUTH_PROVIDER;
    try {
      if (request.method === "GET") {
        const auth = await oauth.parseAuthRequest(request);
        if (auth.redirectUri !== env.CHATGPT_REDIRECT_URI || auth.codeChallengeMethod !== "S256")
          return reply(400, "Unapproved callback or missing S256 PKCE");
        const details = await oauth.describeConsent(auth);
        const consent = await oauth.beginConsent(auth);
        const headers = consent.headers;
        headers.set("content-type", "text/html; charset=utf-8");
        headers.set("cache-control", "no-store");
        headers.set("referrer-policy", "no-referrer");
        headers.set("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
        headers.set("x-content-type-options", "nosniff");
        return new Response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Gitee MCP 授权</title><style>body{font:16px system-ui,sans-serif;max-width:34rem;margin:10vh auto;padding:24px;color:#171717;background:#fff}input,button{font:inherit;padding:12px;margin:8px 0;border:1px solid #aaa;border-radius:8px}input{box-sizing:border-box;width:100%}button{cursor:pointer;background:#171717;color:#fff}p{line-height:1.6;overflow-wrap:anywhere}</style>
<h1>连接 Gitee</h1>
<p>客户端：${escapeHtml(details.clientName)}（名称不代表身份认证）</p>
<p>回调地址：${escapeHtml(auth.redirectUri)}</p>
<p>授权后，ChatGPT 可以使用此实例的 Gitee PAT 所允许的全部操作，包括可能的写入和删除。仅在你主动发起连接时继续。</p>
<form method="post" action="/authorize">
<input type="hidden" name="handle" value="${escapeHtml(consent.handle)}">
<label for="secret">实例所有者授权口令</label>
<input id="secret" type="password" name="secret" maxlength="128" autocomplete="off">
<button name="decision" value="approve">授权</button>
<button name="decision" value="deny">取消</button></form></html>`, { headers });
      }
      if (request.method !== "POST") return reply(405, "Method not allowed");
      if (request.headers.get("origin") !== env.PUBLIC_ORIGIN)
        return reply(403, "Invalid origin");
      if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(request.headers.get("content-type") || ""))
        return reply(415, "Invalid form type");
      const data = await boundedBody(request, 8192);
      if (!data) return reply(413, "Form too large");
      const form = new URLSearchParams(new TextDecoder().decode(data));
      const handle = form.get("handle") || "";
      if (form.get("decision") === "deny") {
        const denied = await oauth.denyConsent(request, handle);
        return new Response(null, { status: 302, headers: denied.headers });
      }
      if (form.get("decision") !== "approve" || !await equalSecret(form.get("secret"), env.OWNER_SECRET))
        return reply(403, "Authorization denied. Restart from ChatGPT.");
      const approved = await oauth.approveConsent(request, handle, { scope: [SCOPE] });
      if (approved.request.redirectUri !== env.CHATGPT_REDIRECT_URI || approved.request.codeChallengeMethod !== "S256")
        return reply(400, "Unapproved authorization request");
      const { redirectTo } = await oauth.completeAuthorization({
        request: approved.request, userId: "owner", metadata: {},
        scope: [SCOPE], props: { epoch: await grantEpoch(env.OWNER_SECRET) },
      });
      approved.headers.set("location", redirectTo);
      approved.headers.set("cache-control", "no-store");
      return new Response(null, { status: 302, headers: approved.headers });
    } catch {
      return reply(400, "Authorization failed or expired. Restart from ChatGPT.");
    }
  },
};

const apiHandler = {
  async fetch(request, env, ctx) {
    // Rotating the owner secret invalidates all previously issued grants at the MCP endpoint.
    if (!await equalSecret(ctx.props?.epoch, await grantEpoch(env.OWNER_SECRET)))
      return reply(401, "Grant revoked", {
        "www-authenticate": 'Bearer error="invalid_token", resource_metadata="' + env.PUBLIC_ORIGIN + '/.well-known/oauth-protected-resource/mcp"'
      });
    const origin = request.headers.get("origin");
    if (origin && origin !== "https://chatgpt.com" && origin !== env.PUBLIC_ORIGIN)
      return reply(403, "Invalid MCP origin");
    return proxyMcp(request, env.GITEE_PAT);
  },
};

export default {
  async fetch(request, env, ctx) {
    if (!configured(env)) return reply(503, "Gateway not configured");
    if (new URL(request.url).origin !== env.PUBLIC_ORIGIN) return reply(404, "Unknown origin");
    const provider = new OAuthProvider({
      apiRoute: "/mcp", apiHandler, defaultHandler,
      authorizeEndpoint: "/authorize",
      tokenEndpoint: "/oauth/token",
      clientRegistrationEndpoint: "/oauth/register",
      scopesSupported: [SCOPE],
      requiredScopes: [SCOPE],
      resourceMetadata: {
        resource: env.PUBLIC_ORIGIN + "/mcp",
        authorization_servers: [env.PUBLIC_ORIGIN],
      },
    });
    return provider.fetch(request, env, ctx);
  },
};
