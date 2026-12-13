// Portable security and transport helpers, testable without Cloudflare.
export const UPSTREAM = "https://api.gitee.com/mcp";
export const SCOPE = "mcp:access";
const requestHeaders = ["accept", "content-type", "mcp-session-id", "mcp-protocol-version", "last-event-id"];
const responseHeaders = ["content-type", "mcp-session-id", "mcp-protocol-version", "retry-after"];
const MAX_BODY = 4 * 1024 * 1024;

export function reply(status, message, headers = {}) {
  return new Response(message, { status, headers: {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...headers
  } });
}

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
}

export function validRedirect(value) {
  try {
    const u = new URL(value);
    return u.origin === "https://chatgpt.com" && !u.username && !u.password &&
      !u.search && !u.hash && (u.pathname === "/connector_platform_oauth_redirect" ||
        /^\/connector\/oauth\/[A-Za-z0-9_-]+$/.test(u.pathname));
  } catch { return false; }
}

export function configured(env) {
  try {
    const u = new URL(env.PUBLIC_ORIGIN);
    return u.protocol === "https:" && u.origin === env.PUBLIC_ORIGIN &&
      validRedirect(env.CHATGPT_REDIRECT_URI) &&
      typeof env.GITEE_PAT === "string" && env.GITEE_PAT.length > 0 &&
      !/[\r\n]/.test(env.GITEE_PAT) &&
      /^[a-fA-F0-9]{64,128}$/.test(env.OWNER_SECRET);
  } catch { return false; }
}

export async function digest(value) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

export async function equalSecret(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length > 128) return false;
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export async function grantEpoch(secret) {
  return Array.from(await digest("openai-mcp-gitee/grant:" + secret), x => x.toString(16).padStart(2, "0")).join("");
}

// Bound request size without trusting Content-Length.
export async function boundedBody(request, max = MAX_BODY) {
  if (!request.body) return new Uint8Array();
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > max)) return null;
  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > max) { await reader.cancel(); return null; }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const data = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
  return data;
}

export async function proxyMcp(request, pat, fetcher = fetch) {
  const url = new URL(request.url);
  if (url.pathname !== "/mcp" || url.search) return reply(404, "Not found");
  if (!["GET", "POST", "DELETE"].includes(request.method))
    return reply(405, "Method not allowed", { allow: "GET, POST, DELETE" });
  // Only explicitly allowed transport headers cross the trust boundary.
  const headers = new Headers();
  for (const name of requestHeaders) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  headers.set("authorization", "Bearer " + pat);
  if (!headers.has("accept")) headers.set("accept", "application/json, text/event-stream");
  const init = { method: request.method, headers, redirect: "manual", signal: request.signal };
  if (request.method === "POST") {
    if (!/^application\/json(?:\s*;|$)/i.test(headers.get("content-type") || ""))
      return reply(415, "Expected application/json");
    try {
      const body = await boundedBody(request);
      if (body === null) return reply(413, "Request too large");
      init.body = body;
    } catch { return reply(400, "Invalid request body"); }
  }
  let upstream;
  try { upstream = await fetcher(UPSTREAM, init); }
  catch { return reply(502, "Gitee MCP unavailable"); }
  if (upstream.status >= 300 && upstream.status < 400 ||
      upstream.status === 401 || upstream.status === 403 || upstream.status >= 500) {
    await upstream.body?.cancel();
    // Never relay upstream credentials, redirects or auth challenges to ChatGPT.
    return reply(502, "Gitee MCP rejected the request or is unavailable; check the PAT and service.");
  }
  const safe = new Headers({ "cache-control": "no-store", "x-content-type-options": "nosniff" });
  for (const name of responseHeaders) {
    const value = upstream.headers.get(name);
    if (value !== null) safe.set(name, value);
  }
  // Keep the stream intact (SSE and JSON); never buffer a streaming response.
  return new Response(upstream.body, { status: upstream.status, headers: safe });
}
