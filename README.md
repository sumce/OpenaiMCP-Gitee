# OpenaiMCP-Gitee

将 ChatGPT Web 的 OAuth MCP 客户端连接到 Gitee 官方远程 MCP（PAT 鉴权）。这是**个人自托管、单所有者**的网关，不是 Gitee 官方插件，也不是多租户服务。

ChatGPT → OAuth 2.1 / PKCE → Cloudflare Worker → Bearer PAT → https://api.gitee.com/mcp

使用 Cloudflare Workers OAuth Provider 处理 DCR、授权码、S256 PKCE、资源发现与令牌验证；转发 MCP Streamable HTTP（包括 SSE、会话 ID、GET/POST/DELETE）。不调用 OpenAI 模型 API、不使用 OpenAI Tunnel。Gitee 提供哪些工具及权限取决于上游和 PAT。

## 部署

需要 Node.js 22.18+、Cloudflare 账号及 Gitee PAT。先给 PAT 最少权限，建议首先仅授权读取操作。不要将真实 PAT 或授权口令写入仓库、聊天、URL 或日志。

1. 克隆本仓库，运行 `npm install`、`npm test`、`npm run build`。
2. 运行 `npx cf auth login` 登录 Cloudflare（可先用 `npx cf --help` 查看 CLI）。复制 `.dev.vars.example` 为 `.dev.vars`，填写：
   - `PUBLIC_ORIGIN`：Worker 的完整 HTTPS origin，例如 https://openai-mcp-gitee.YOUR-SUBDOMAIN.workers.dev，不带 /mcp 或尾部斜线。
   - `CHATGPT_REDIRECT_URI`：ChatGPT 管理页面显示的**准确**回调 URI；初次使用可先设置 https://chatgpt.com/connector_platform_oauth_redirect 。
   - `GITEE_PAT`：Gitee 私人访问令牌。
   - `OWNER_SECRET`：随机生成的 32 字节十六进制口令，例如 `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`。保存于密码管理器。
3. 运行 `npx cf deploy --secrets-file .dev.vars`，由 CLI 配置 Worker、KV 和 Secrets。确认部署后的 URL 与 PUBLIC_ORIGIN 完全一致。若不一致，更新配置及 secret。
4. 访问 `https://YOUR-WORKER/health`，预期返回 200。访问 `/mcp`，无令牌应返回 401 和 OAuth challenge。检查 `/.well-known/oauth-authorization-server` 与 `/.well-known/oauth-protected-resource/mcp`。
5. ChatGPT → 设置 → 插件/应用 → 添加自定义 MCP 服务器：名称 Gitee，URL `https://YOUR-WORKER/mcp`，身份验证 OAuth，选择动态客户端注册（DCR）。如管理页给出不同回调 URI，将准确值更新为 CHATGPT_REDIRECT_URI，重新授权。不要关闭身份验证。
6. 浏览器打开网关授权页时检查域名、回调地址和风险提示，输入 OWNER_SECRET（不是 Gitee PAT），然后授权。先测试列出仓库或读取文件，再按需要开启写入权限。

更新单个 secret：`npx cf workers secrets update CHATGPT_REDIRECT_URI --worker openai-mcp-gitee`（终端提示输入）。也可通过 Cloudflare Dashboard 编辑。使用新的实例域名或不同用户时应使用独立 KV 与独立 PAT。

## 安全边界

- 仅一个所有者；公开 DCR 不等于公开数据访问。授权页校验指定 ChatGPT 回调、S256、一次性浏览器绑定 consent、请求 Origin 和高熵口令。
- 仅固定 Gitee HTTPS 目标，替换 Authorization，禁止跟随重定向；不传 Cookie、客户端密钥或任意转发头。上游 401/403/5xx 不向 ChatGPT 暴露详情。
- 全部上游 MCP 工具会被转发，包括 PAT 允许的写入/删除操作。当前未实现每工具权限隔离；不能用此服务给不可信用户共享同一个 PAT。
- 轮换 OWNER_SECRET 立即在 MCP 层拒绝旧 grant；同时撤销或轮换 Gitee PAT 可保护 Gitee 资源。请断开 ChatGPT 连接后重新授权。定期清理过期 OAuth KV 数据；KV 有最终一致性，不适合高安全多租户系统。
- 生产环境建议对 /authorize 和 /oauth/register 配置 Cloudflare WAF 限速，避免注册滥用；关闭敏感请求日志、保护账号。不要公开 .dev.vars。
- 兼容性验证：单元测试覆盖代理和基础安全边界；真实 ChatGPT DCR、OAuth token exchange、Gitee initialize/tools/list/SSE 及会话行为需要使用已部署实例和真实凭据验证。当前不声称端到端验证成功。若 Gitee 使用新的协议版本或 ChatGPT 拒绝工具 schema，需要进一步适配。
- 不需要 OpenAI API Key，但 Cloudflare、Gitee 和 ChatGPT 的各自套餐与用量限制仍适用。

## 参考

- [OpenAI OAuth](https://developers.openai.com/plugins/build/auth)
- [Gitee Remote MCP](https://blog.gitee.com/2026/01/26/gitee-mcp-support-remote-access-no-local-deployment-ai-assistant-plug-and-play/)
- [Workers OAuth Provider](https://github.com/cloudflare/workers-oauth-provider)
- [Cloudflare CLI](https://developers.cloudflare.com/cf/)
