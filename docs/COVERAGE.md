# Gitee interface coverage — v0.4.0

Audit date: 2026-12-13. Sources:
- Live official MCP endpoint: https://api.gitee.com/mcp (public tools/list returned 25 tools; no PAT or writes used).
- Official source registration: https://gitee.com/oschina/mcp-gitee/blob/master/main.go
- Official machine-readable REST definition: https://gitee.com/api/v5/swagger_doc.json
- MCP tool specification: https://modelcontextprotocol.io/specification/2025-11-25/server/tools

## MCP inventory

The live upstream catalog contains 25 tool names. With full dynamic-write consent, all 25 names are mapped: 24 forwarded dynamically; get_file_content intentionally replaced with the compatible UTF-8 REST adapter. Five additional local tools bring the complete catalog to 30: gateway_get_profile, list_repo_branches, create_branch, commit_file and commit_files. Read-only and legacy write grants see policy-filtered subsets. This is catalog coverage, not proof that every tool operation succeeds.

The historical risk classifications in catalog.mjs are not a discovery whitelist. They preserve the legacy consent boundary and classify unannotated historical read tools. A live metadata check found every one of the 25 tools emitted the identical default risk tuple (readOnlyHint=false, destructiveHint=true, idempotentHint=false, openWorldHint=true). For only this exact default tuple or missing risk hints, historical reviewed reads retain their classification; unknown tools remain write-risk. Unrecognized and potentially mutating tools require explicit dynamic-write consent. The PAT must independently authorize the operation. Upstream hints are advisory, and only the fixed official endpoint is consulted.

## REST inventory

The live Swagger audit found version 5.4.93, 177 paths and 266 HTTP operations: 7 direct adapter matches, 26 candidate upstream correspondences, and 233 operations without a mapped correspondence. One MCP tool can represent several REST operations, and some MCP tools use services outside the published REST definition.

The audit categorizes EVERY documented HTTP method/path pair:
- Direct adapter: an explicit local tool calls this endpoint; may support only some parameters or modes (file reads are single UTF-8 text files, not directory listing).
- Upstream candidate: semantic correspondence to an upstream tool, not a verified handler contract; inspect upstream implementation before claiming endpoint-level coverage.
- Not mapped: no correspondence in this audit's mapping table; not implemented by a local adapter. This does not prove an upstream internal handler never uses it.

The gateway intentionally does not expose arbitrary REST URLs, methods or automatic Swagger-to-write-tool conversion. Additional REST capabilities require reviewed adapters, especially administrative, destructive and write operations.

## Reproduce

Download the official Swagger document and the upstream tools/list response, then run:
`node scripts/audit-coverage.mjs swagger.json audit-output mcp.json`

The Gitee interface coverage audit workflow fetches public definitions without credentials. It publishes summary.json, rest-operations.csv (all method/path pairs) and mcp-tools.csv (all tool mappings). Source hashes and timestamps are recorded. If live MCP discovery is unavailable, the script labels the source-code inventory fallback rather than claiming live verification. An unavailable REST definition fails the audit.

## Known limitations

Resources/prompts are not mapped by this tools-oriented gateway. The official Gitee server currently registers tools; new protocol capability categories require review. Dynamic catalog is limited to 16 pages, 1,024 tools and 4 MiB aggregate; an exceeded limit returns an explicit error. ChatGPT may cache tool lists. No real repository writes are performed during CI or the audit.
