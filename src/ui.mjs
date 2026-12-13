import {escapeHtml as esc} from "./core.mjs";
import {styles} from "./styles.mjs";
export const VERSION="0.5.0";
export function preferences(request){
  const u=new URL(request.url), explicit=u.searchParams.get("lang");
  const lang=explicit==="en"||explicit==="zh"?explicit:/^zh(?:[-,;]|$)/i.test(request.headers.get("accept-language")||"")?"zh":"en";
  const raw=u.searchParams.get("theme");
  return {lang,theme:["light","dark","system"].includes(raw)?raw:"system",url:u};
}
const t=(p,zh,en)=>p.lang==="zh"?zh:en;
function href(p,path){const u=new URL(path,p.url.origin);u.searchParams.set("lang",p.lang);u.searchParams.set("theme",p.theme);return esc(u.pathname+u.search);}
function prefLink(p,key,value,label){
  const u=new URL(p.url);u.searchParams.set(key,value);
  // Relative path only; OAuth query stays on the same origin, never sent to external links.
  return '<a href="'+esc(u.pathname+u.search)+'"'+(p[key]===value?' aria-current="true"':'')+'>'+esc(label)+'</a>';
}
const text=(p,zh,en)=>esc(t(p,zh,en));
function nav(p){return '<a class="skip" href="#main">'+text(p,"跳到内容","Skip to content")+'</a><header class="top"><a class="brand" href="'+href(p,"/")+'">UNSIAO <small> / Gitee MCP</small></a><nav class="prefs" aria-label="'+text(p,"显示设置","Display preferences")+'">'+prefLink(p,"lang","zh","中文")+prefLink(p,"lang","en","EN")+'<span aria-hidden="true">·</span>'+prefLink(p,"theme","system",t(p,"跟随系统","System"))+prefLink(p,"theme","light",t(p,"浅色","Light"))+prefLink(p,"theme","dark",t(p,"深色","Dark"))+'</nav></header>';}
function footer(p){return '<footer class="footer"><nav aria-label="'+text(p,"页脚导航","Footer navigation")+'"><a href="'+href(p,"/privacy")+'">'+text(p,"隐私政策","Privacy")+'</a><a href="'+href(p,"/terms")+'">'+text(p,"服务条款","Terms")+'</a><a href="'+href(p,"/revoke")+'">'+text(p,"撤销授权","Revoke access")+'</a><a href="https://github.com/sumce/OpenaiMCP-Gitee">GitHub</a></nav><p>'+text(p,"UNSIAO 独立开源项目 · 非 OpenAI 或 Gitee 官方服务。","Independent open-source project by UNSIAO. Not affiliated with OpenAI or Gitee.")+'</p></footer>';}
const securityHeaders={"content-type":"text/html; charset=utf-8","cache-control":"no-store","referrer-policy":"strict-origin","x-content-type-options":"nosniff","content-security-policy":"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"};
export function render(p,title,body,{kind="narrow",extra,allowCallback=false,status=200}={}){
  const headers=new Headers(extra);for(const [k,v] of Object.entries(securityHeaders))headers.set(k,v);
  if(allowCallback)headers.set("content-security-policy",securityHeaders["content-security-policy"].replace("form-action 'self'","form-action 'self' https://chatgpt.com"));
  const html='<!doctype html><html lang="'+(p.lang==="zh"?"zh-CN":"en")+'" data-theme="'+p.theme+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>'+esc(title)+' · Gitee MCP</title><style>'+styles+'</style></head><body>'+nav(p)+'<main id="main" class="'+kind+'">'+body+'</main>'+footer(p)+'</body></html>';
  return new Response(html,{status,headers});
}
const intro=(title,desc="",eyebrow="")=>'<header class="intro">'+(eyebrow?'<p class="eyebrow">'+esc(eyebrow)+'</p>':'')+'<h1>'+esc(title)+'</h1>'+(desc?'<p class="muted">'+esc(desc)+'</p>':'')+'</header>';
function section(title,body){return '<section><h2>'+esc(title)+'</h2><p>'+esc(body)+'</p></section>';}
export function home(p,origin){
 const title=t(p,"让 ChatGPT 连接 Gitee","Connect ChatGPT to Gitee");
 const body=intro(title,t(p,"在对话中读取代码、管理仓库并协作开发。使用你自己的 Gitee 账号授权。","Read code, manage repositories and collaborate in conversation using your own Gitee authorization."),"OpenaiMCP-Gitee · v"+VERSION)
 +'<section><h2>'+text(p,"MCP 服务器地址","MCP server URL")+'</h2><code class="endpoint">'+esc(origin)+"/mcp"+'</code><p class="help">'+text(p,"选中并复制地址。","Select and copy this address.")+'</p></section><section><h2>'+text(p,"连接步骤","Get connected")+'</h2><ol class="steps"><li>'+text(p,"在支持自定义 MCP 的 ChatGPT 中添加服务器地址。","Add the server URL in ChatGPT custom MCP settings.")+'</li><li>'+text(p,"选择 OAuth，优先使用 CIMD，也支持 DCR。","Select OAuth with CIMD (preferred) or DCR.")+'</li><li>'+text(p,"创建最小权限的 Gitee PAT，在授权页面输入并选择访问权限。","Create a least-privilege Gitee PAT, enter it on the authorization page and choose permissions.")+'</li></ol><div class="inline-links"><a class="btn primary" href="https://gitee.com/profile/personal_access_tokens">'+text(p,"创建 Gitee 令牌","Create a Gitee token")+'</a><a class="btn" href="https://github.com/sumce/OpenaiMCP-Gitee">'+text(p,"查看源代码","View source")+'</a></div></section><div class="features">'+section(t(p,"独立授权","Independent access"),t(p,"每个连接使用自己的令牌，无共享账号。","Each connection uses its own token. No shared account."))+section(t(p,"动态工具","Dynamic tools"),t(p,"自动发现上游 MCP 工具；默认只读。","Discover upstream MCP tools automatically; read-only by default."))+section(t(p,"可撤销","Revocable"),t(p,"保存撤销码，随时结束连接。","Keep your recovery code to revoke a connection."))+'</div>';
 return render(p,title,body,{kind:"home"});
}
export function consentPage(p,{clientName,redirectUri,handle,recovery,headers}){
 const title=t(p,"连接 Gitee 账户","Connect your Gitee account");
 const body=intro(title,t(p,"仅在你主动从 ChatGPT 发起连接时继续。请在输入令牌前选择语言和主题。","Continue only if you initiated this connection from ChatGPT. Choose language and theme before entering your token."),"Gitee MCP")
 +'<div class="meta"><dl><dt>'+text(p,"请求访问的客户端","Requesting client")+'</dt><dd>'+esc(clientName)+'</dd><dt>'+text(p,"回调地址","Callback URL")+'</dt><dd>'+esc(redirectUri)+'</dd></dl></div>'
 +'<form method="post" action="/authorize"><input type="hidden" name="handle" value="'+esc(handle)+'"><input type="hidden" name="lang" value="'+p.lang+'"><input type="hidden" name="theme" value="'+p.theme+'"><div class="field"><label for="pat">'+text(p,"Gitee 个人访问令牌","Gitee personal access token")+'</label><input id="pat" name="pat" type="password" maxlength="256" required autocomplete="off" spellcheck="false" aria-describedby="pat-help"><p id="pat-help" class="help">'+text(p,"使用自己的最小权限令牌。","Use your own least-privilege token.")+' <a href="https://gitee.com/profile/personal_access_tokens" target="_blank" rel="noopener noreferrer">'+text(p,"创建令牌（新窗口）","Create a token (new tab)")+'</a></p></div>'
 +'<fieldset><legend>'+text(p,"访问权限","Access permissions")+'</legend><div class="permission"><span class="read-indicator" aria-hidden="true">✓</span><span><strong>'+text(p,"读取仓库（默认）","Read repositories (default)")+'</strong><small>'+text(p,"查看代码、分支、Issue 和 PR，受令牌权限限制。","Read code, branches, issues and pull requests within token permissions.")+'</small></span></div><label class="permission"><input type="checkbox" name="write" value="yes"><span><strong>'+text(p,"允许现有写入操作","Allow existing write operations")+'</strong><small>'+text(p,"创建分支、提交代码、创建或合并 PR 等。","Create branches, commit code, create or merge pull requests and other existing writes.")+'</small></span></label><label class="permission"><input type="checkbox" name="dynamic_write" value="yes"><span><strong>'+text(p,"允许当前及未来新增工具","Allow current and future upstream tools")+'</strong><small>'+text(p,"必须同时勾选写入授权。包括未知风险、写入和删除操作。","Requires the write option above. Includes unknown-risk, write and delete operations.")+'</small></span></label></fieldset>'
 +'<div class="field"><label for="recovery">'+text(p,"保存独立撤销码","Save your recovery code")+'</label><input id="recovery" readonly name="recovery" value="'+esc(recovery)+'" autocomplete="off" spellcheck="false" aria-describedby="recovery-help"><p id="recovery-help" class="help">'+text(p,"选中并复制，私下保存。用于撤销本次连接，无法找回。","Select and copy; keep it private. It revokes this connection and cannot be recovered.")+'</p></div>'
 +'<label class="agree"><input type="checkbox" name="accept" value="yes" required><span>'+text(p,"我已保存撤销码，并同意","I saved my recovery code and agree to the")+' <a href="'+href(p,"/privacy")+'" target="_blank" rel="noopener noreferrer">'+text(p,"隐私政策","privacy policy")+'</a> '+text(p,"与","and")+' <a href="'+href(p,"/terms")+'" target="_blank" rel="noopener noreferrer">'+text(p,"服务条款","terms of service")+'</a> '+text(p,"及上述授权。","and the selected permissions.")+'</span></label><div class="actions"><button class="btn primary" name="decision" value="approve">'+text(p,"继续授权","Continue")+'</button><button class="btn" name="decision" value="deny" formnovalidate>'+text(p,"取消","Cancel")+'</button></div></form><p class="notice">'+text(p,"令牌由此独立网关处理，并非 OpenAI 或 Gitee 官方登录页面。","Your token is processed by this independent gateway, not an official OpenAI or Gitee sign-in page.")+'</p>';
 return render(p,title,body,{extra:headers,allowCallback:true});
}
export function privacy(p){
 const title=t(p,"隐私政策","Privacy policy");
 return render(p,title,intro(title,t(p,"我们如何处理连接和授权数据。","How connection and authorization data are processed."))
 +section(t(p,"处理的数据","Data we process"),t(p,"本服务接收你提供的 Gitee PAT、MCP 请求及响应、OAuth 连接元数据，以便在授权范围内向 Gitee 转发请求。","We process your Gitee PAT, MCP requests and responses, and OAuth connection metadata to forward authorized requests to Gitee."))
 +section(t(p,"凭据与基础设施","Credentials and infrastructure"),t(p,"PAT 由 OAuth Provider 加密存储在 Cloudflare KV 授权属性中，并在授权请求中解密使用。运营者及基础设施能够处理数据，本服务不是零知识服务。仅使用你信任的实例。不会有意记录请求正文或出售凭据；基础设施可能依其政策保留运行记录。Gitee 和 ChatGPT 按各自政策处理数据。","PATs are encrypted in OAuth Provider grant properties in Cloudflare KV and decrypted for authorized requests. The operator and infrastructure can process data; this is not a zero-knowledge service. Use only an instance you trust. We do not intentionally log request bodies or sell credentials. Infrastructure may retain operational records under its policies. Gitee and ChatGPT process data under their own policies."))
 +section(t(p,"保留及撤销","Retention and revocation"),t(p,"授权最长 30 天。使用撤销码撤销连接，或直接在 Gitee 撤销 PAT。KV 同步可能存在延迟。","Grants expire within 30 days. Revoke using your recovery code or revoke the PAT directly at Gitee. KV propagation may be delayed."))
 +'<p><a href="'+href(p,"/revoke")+'">'+text(p,"撤销授权","Revoke access")+'</a> · <a href="https://github.com/sumce/OpenaiMCP-Gitee/issues">'+text(p,"联系维护者（不要发布密钥）","Contact maintainer (never post secrets)")+'</a></p>',{kind:"document"});
}
export function terms(p){
 const title=t(p,"服务条款","Terms of service");
 return render(p,title,intro(title)+section(t(p,"授权范围","Authorized use"),t(p,"仅授权你有权访问的 Gitee 资源。不得滥用、攻击或违反 Gitee、OpenAI、Cloudflare 的条款。","Use only Gitee resources you are authorized to access. Do not abuse or attack services or violate Gitee, OpenAI or Cloudflare terms."))
 +section(t(p,"写入与删除","Writes and deletes"),t(p,"写入及删除取决于你的 PAT 和选择的授权。使用最小权限，并在操作前检查目标和变更。无需使用时撤销凭据。","Writes and deletes depend on your PAT and selected consent. Use least privilege and review targets and changes before operations. Revoke credentials when no longer needed."))
 +section(t(p,"服务可用性","Availability"),t(p,"服务按现状提供，可能中断或限制访问，不保证持续可用。","The service is provided as-is and may be interrupted or limited. Uptime is not guaranteed.")),{kind:"document"});
}
export function revokePage(p,done=false){
 const title=done?t(p,"撤销请求已处理","Revocation processed"):t(p,"撤销授权","Revoke access");
 return render(p,title,intro(title,done?t(p,"如撤销码对应有效连接，授权已标记撤销。建议同时在 Gitee 撤销 PAT；KV 同步可能存在延迟。","If the recovery code matched a valid connection, access has been marked revoked. Revoke the PAT at Gitee as well; KV propagation may be delayed."):t(p,"使用连接时保存的独立撤销码。此操作会结束对应连接。","Use the recovery code saved when connecting. This ends the corresponding connection."))
 +(done?'<a class="btn" href="'+href(p,"/")+'">'+text(p,"返回首页","Back to home")+'</a>':'<form method="post" action="/revoke"><input type="hidden" name="lang" value="'+p.lang+'"><input type="hidden" name="theme" value="'+p.theme+'"><div class="field"><label for="code">'+text(p,"撤销码","Recovery code")+'</label><input id="code" name="code" type="password" required minlength="64" maxlength="64" pattern="[a-f0-9]{64}" autocomplete="off" spellcheck="false" aria-describedby="code-help"><p id="code-help" class="help">'+text(p,"输入 64 位十六进制撤销码。","Enter the 64-character hexadecimal recovery code.")+'</p></div><button class="btn danger" type="submit">'+text(p,"撤销连接","Revoke connection")+'</button></form>')
 +'<p class="notice"><a href="https://gitee.com/profile/personal_access_tokens">'+text(p,"也可以在 Gitee 直接撤销 PAT。","You can also revoke your PAT directly in Gitee.")+'</a></p>');
}
export function errorPage(p,status,code){
 const revoke=code.startsWith("REVOKE"), notFound=status===404;
 const title=notFound?t(p,"找不到页面","Page not found"):revoke?t(p,"无法撤销连接","Unable to revoke connection"):t(p,"无法完成授权","Unable to complete authorization");
 const desc=notFound?t(p,"请返回首页。","Return to the home page."):revoke?t(p,"检查撤销码后重试。","Check your recovery code and try again."):t(p,"请关闭此页面，在 ChatGPT 中重新发起连接，并使用新打开的授权页面。","Close this page, restart the connection in ChatGPT, and use the newly opened authorization page.");
 // Never echo request parameters, credentials or internal exception messages.
 return render(p,title,intro(title,desc)+'<p class="error-code">'+esc(code)+'</p><a class="btn" href="'+href(p,revoke?"/revoke":"/")+'">'+text(p,revoke?"返回撤销页面":"返回首页",revoke?"Back to revoke access":"Back to home")+'</a>',{status});
}
export function formPreferences(p,form){const lang=form.get("lang"),theme=form.get("theme");return {...p,lang:lang==="zh"||lang==="en"?lang:p.lang,theme:["system","light","dark"].includes(theme)?theme:p.theme};}
