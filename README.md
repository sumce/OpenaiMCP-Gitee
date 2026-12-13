# OpenaiMCP-Gitee

Unofficial, open-source Gitee MCP gateway for ChatGPT. Current release: **v0.5.0**.

**Verified public endpoint:** `https://openai-mcp-gitee-public.abxup.workers.dev/mcp`  
[Home](https://openai-mcp-gitee-public.abxup.workers.dev/) · [Privacy](https://openai-mcp-gitee-public.abxup.workers.dev/privacy) · [Terms](https://openai-mcp-gitee-public.abxup.workers.dev/terms) · [Revoke](https://openai-mcp-gitee-public.abxup.workers.dev/revoke)

The custom domain `https://gitee.mcp.aosa.me/mcp` is deployed but automatic clients may encounter Cloudflare Bot Fight Mode challenges. Use the workers.dev endpoint until resolved.

## Connect / 接入
1. In ChatGPT custom MCP settings choose OAuth and CIMD (preferred) or DCR, and enter the verified endpoint.
2. Create a least-privilege [Gitee PAT](https://gitee.com/profile/personal_access_tokens), including user_info for identity and appropriate repository read permissions.
3. Enter the PAT only on the trusted HTTPS authorization page. Save the private recovery code. Write access is opt-in.
4. Revoke from /revoke or revoke your PAT in Gitee. Grants expire within 30 days.

## Features
- Multi-user OAuth 2.1, PKCE S256, CIMD (none/private_key_jwt) and DCR.
- Provider-encrypted per-grant PATs, authenticated session IDs, per-IP and per-connection approximate rate limits.
- Dynamic upstream MCP discovery and schema mapping; unknown-risk tools require additional dynamic-write consent. Old grants retain their previous write scope.
- get_file_content uses authenticated Gitee REST API and a distinct file_content result field; decodes UTF-8 text up to 256 KiB. Binary files, directories, invalid paths and oversized files return errors.
- Stable profile ID derived from Gitee account ID.

## Dynamic catalog and security
- Each tools/list retrieves every upstream page (16 pages, 1,024 tools, 4 MiB aggregate; limit failures are explicit), preserving schemas and sanitizing UI metadata. Local extensions override same-name upstream tools. No hard-coded discovery allowlist for full dynamic consent.
- Each upstream tools/call re-discovers the catalog using the same user's PAT and session; removed tools are denied and risk is re-evaluated. No cross-account catalog cache. Extra upstream request latency is intentional. Explicit upstream read-only hints from the fixed official server and historical reviewed read classifications support read-only mode when the upstream omits hints or emits the exact observed default tuple (all 25 Gitee tools used that tuple at audit time); hints are advisory, not a substitute for least-privilege PATs.
- To allow all current and future upstream tools, reconnect and explicitly select both write and dynamic-tool consent. Existing grants do not silently gain this scope. Unknown tools without read-only hints are treated as potentially destructive writes.
- Upstream tools/list_changed is advertised only if upstream reports support. Existing Streamable HTTP/SSE forwarding retained; resources/prompts are not exposed by this tool-oriented gateway.
- Local REST adapters remain separately validated. Full dynamic MCP coverage does not mean all REST API operations are implemented. See docs/COVERAGE.md and scripts/audit-coverage.mjs. Refresh ChatGPT's tool catalog after upstream changes.

## Code repair workflow
List branches with `list_repo_branches`, create a fix branch with `create_branch`, read files with `get_file_content`, and submit text changes with `commit_file` (one file, blob SHA required for updates) or `commit_files` (one batch commit through Gitee's multi-file endpoint, expected head required). Then compare and open a PR. These writes require prior write opt-in, a suitable PAT, and an explicit non-default target branch. Multi-file head checking is preflight, not an atomic compare-and-swap; supply per-file last commit IDs when available. No automatic write retries. Live write API behavior needs verification on a disposable repository.

## Web UI
The standalone web and OAuth pages use an independent server-rendered design system inspired by OpenAI's UI guidelines: native typography, neutral semantic color tokens, explicit focus states, responsive layouts and Chinese/English localization. Choose System/Light/Dark or language through URL preferences before entering credentials. No remote fonts, analytics, client JavaScript, or external UI dependencies. This is not an official OpenAI sign-in experience or an in-chat widget. Automated browser and axe checks are not a full accessibility certification. Run `npm run test:ui` after `npx playwright install chromium`.

## Development
Node >=22.18; npm install, npm test, npm run build, npm run test:integration. Configure PUBLIC_ORIGIN, OAUTH_KV, AUTH_LIMIT and MCP_LIMIT using cloudflare.config.ts. Use a separate KV per origin; disable request-body logging and preview URLs. Enable global_fetch_strictly_public. Review infrastructure cost and abuse protections before running a public service. Existing authorization storage should be preserved when updating the same origin.

## Limitations
PATs are handled by the operator's infrastructure; not zero-knowledge. No secrets in URLs or logs. KV revocation can propagate with delay; revoke upstream PAT for immediate protection. Gitee tool schemas remain subject to upstream changes. A real single-account connection and several read operations have been observed; mock tests are not proof of all live capabilities or marketplace approval. Write operations are not tested against real repositories. See SECURITY.md.

## License
MIT for project code; third-party dependencies retain their own licenses. Independent service, not affiliated with OpenAI or Gitee.

## References
- https://developers.openai.com/plugins/build/mcp-server
- https://developers.openai.com/plugins/build/auth
- https://gitee.com/api/v5/swagger
- https://github.com/cloudflare/workers-oauth-provider
