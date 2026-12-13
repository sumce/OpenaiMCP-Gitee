# OpenaiMCP-Gitee v0.3.1 — Public multi-user preview

Unofficial, open-source Gitee MCP gateway for ChatGPT. Each connection uses the user's own PAT; no shared administrator token. Uses OAuth 2.1/DCR, S256 PKCE, Cloudflare Workers OAuth Provider encrypted grant properties, and grant-specific authenticated encryption for MCP session IDs.

## Use

1. Open ChatGPT custom MCP settings; choose OAuth with CIMD (preferred) or DCR. Server URL: https://gitee.mcp.aosa.me/mcp (after public version is deployed).
2. Create a least-privilege personal token on https://gitee.com/profile/personal_access_tokens. Prefer read-only permissions for initial tests.
3. On the gateway authorization page, check the domain and callback, enter your own PAT, save the independently generated recovery code privately, then consent.
4. Revoke via /revoke with the recovery code or revoke the PAT at Gitee. Grants expire after a maximum of 30 days. Reconnect to rotate credentials. KV propagation can delay revocation; revoke at Gitee for immediate upstream protection.

## Deployment

`npm install && npm test && npm run build` with Node 22+. Use a dedicated **new KV namespace** for public deployment (do not reuse v0.1 private grants), bind OAUTH_KV, configure PUBLIC_ORIGIN as the HTTPS origin with no trailing slash. No GITEE_PAT or OWNER_SECRET global values. Disable workers.dev/preview URLs, request logging, and query/body logging. Use custom domain. Bind AUTH_LIMIT (30/minute per IP) and MCP_LIMIT (120/minute per connection), as in cloudflare.config.ts. Limits are approximate and per Cloudflare location; add WAF controls and review quota before broad public launch. Verify HTTPS, discovery, DCR, real token exchange and Gitee calls with two separate test accounts before exposing publicly. Build success is not end-to-end validation.

## Security model and limitations

- Provider encrypts PAT-containing grant props in KV; app does not write a plaintext PAT. This is not end-to-end encryption against the operator. No PAT in URLs, client metadata or source.
- Only official ChatGPT callback patterns are allowed; DCR exact URI binding and PKCE are enforced. Client display names are not proof of identity.
- OAuth grant properties and sealed session IDs are unique per connection; no global user fallback. Revocation uses a 256-bit recovery code; only its hash identifies the grant. A tombstone persists beyond maximum grant lifetime. KV is eventually consistent; revocation is not globally instantaneous.
- PAT format is checked, but actual PAT validity/permissions are determined by Gitee on the first MCP request. No claim that Gitee OAuth access tokens are accepted by its MCP endpoint.
- Only tools documented in Gitee's v1.0.0 MCP package are exposed. Read-only by default; reviewed write tools require an explicit opt-in at consent, including existing grants (reconnect to opt in). Actual permissions remain limited by the PAT. Include user_info permission for the profile tool. Unknown tools are denied. Upstream parameter schemas are shape-checked, not fully audited; the upstream enforces tool parameters. Streaming and session headers preserved; real upstream behavior still requires testing.
- Public service requires abuse controls, operational review, published privacy notice and terms, and operator review of retention/contact details before launch. Draft notices at /privacy and /terms. No marketplace approval is implied. Public usage may incur infrastructure costs.

## v0.3 compatibility audit

- CIMD fetch restricted to official ChatGPT metadata URL patterns; DCR still supported. SSRF-protection runtime flag enabled. The provider validates OAuth token, PKCE, issuer/resource and required scope.
- Profile tool resolves the authenticated Gitee account via the fixed user API and returns a stable hashed numeric provider ID, no email or token in output.
- Tool catalog is filtered to documented names; annotations and OAuth security schemes are generated locally, unknown tools and unapproved writes blocked at call time. Only tool-related MCP methods exposed. Initialization advertises gateway identity. JSON and bounded SSE catalog responses supported.
- Verification: run npm test, npm run build, npm run test:integration. Runtime test uses mocked Gitee and ChatGPT metadata, not real user tokens. Test with MCP Inspector and real accounts before claiming full compliance; actual production edge access and remote schemas require verification.
- No OIDC/workspace domain restriction claim, no marketplace approval, no assertion that all Gitee tools are supported.

## Browser authorization fix (v0.3.1)

HTML navigation forms under Referrer-Policy: no-referrer can send Origin: null, which the CSRF origin check correctly rejects. Use strict-origin (origin only, no query/path) for HTML pages, preserve exact Origin validation, and explicitly permit the ChatGPT OAuth callback in the authorization page's form-action CSP. Error codes AUTH_START, AUTH_ORIGIN, AUTH_CONSENT distinguish failures without exposing credentials or internal exceptions. Start a fresh authorization after updating.

## References
- https://developers.openai.com/plugins/build/auth
- https://developers.openai.com/plugins/build/mcp-server
- https://www.npmjs.com/package/@gitee/mcp-gitee
- https://github.com/cloudflare/workers-oauth-provider
- https://gitee.com/profile/personal_access_tokens
