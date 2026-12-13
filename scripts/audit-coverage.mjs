import {readFile,writeFile,mkdir} from "node:fs/promises";
import {createHash} from "node:crypto";
import {repoTools} from "../src/repo-write.mjs";
import {fileTool} from "../src/file.mjs";
import {profileTool,governedTools} from "../src/governance.mjs";
const baseline="list_user_repos get_file_content search_files_by_content create_repo create_release list_releases search_open_source_repositories fork_repository compare_branches_tags list_repo_pulls create_pull update_pull get_pull_detail merge_pull get_diff_files manage_pull_review create_comment list_comments create_issue update_issue get_repo_issue_detail list_repo_issues list_user_notifications get_user_info search_users".split(" ");
// Public registration inventory from oschina/mcp-gitee main.go (2026-12-13).
// This table is an audit reference, never a runtime discovery allowlist.
const local={
  "GET /user":["gateway_get_profile"],
  "GET /repos/{owner}/{repo}/contents/{path}":["get_file_content"],
  "GET /repos/{owner}/{repo}/branches":["list_repo_branches"],
  "POST /repos/{owner}/{repo}/branches":["create_branch"],
  "POST /repos/{owner}/{repo}/contents/{path}":["commit_file"],
  "PUT /repos/{owner}/{repo}/contents/{path}":["commit_file"],
  "POST /repos/{owner}/{repo}/commits":["commit_files"]
};
// Candidate upstream correspondences; existence in Swagger is NOT proof of
// upstream handler implementation, authorization or actual successful calls.
const candidates={
  "GET /user":["get_user_info"],
  "GET /user/repos":["list_user_repos"],
  "GET /repos/{owner}/{repo}/releases":["list_releases"],
  "POST /repos/{owner}/{repo}/releases":["create_release"],
  "POST /user/repos":["create_repo"],
  "POST /orgs/{org}/repos":["create_repo"],
  "POST /enterprises/{enterprise}/repos":["create_repo"],
  "POST /repos/{owner}/{repo}/forks":["fork_repository"],
  "GET /repos/{owner}/{repo}/compare/{base}...{head}":["compare_branches_tags"],
  "GET /repos/{owner}/{repo}/pulls":["list_repo_pulls"],
  "POST /repos/{owner}/{repo}/pulls":["create_pull"],
  "GET /repos/{owner}/{repo}/pulls/{number}":["get_pull_detail"],
  "PATCH /repos/{owner}/{repo}/pulls/{number}":["update_pull"],
  "PUT /repos/{owner}/{repo}/pulls/{number}/merge":["merge_pull"],
  "GET /repos/{owner}/{repo}/pulls/{number}/files":["get_diff_files"],
  "POST /repos/{owner}/{repo}/pulls/{number}/review":["manage_pull_review"],
  "POST /repos/{owner}/{repo}/pulls/{number}/test":["manage_pull_review"],
  "DELETE /repos/{owner}/{repo}/pulls/{number}/review":["manage_pull_review"],
  "DELETE /repos/{owner}/{repo}/pulls/{number}/test":["manage_pull_review"],
  "GET /repos/{owner}/{repo}/pulls/{number}/comments":["list_comments"],
  "POST /repos/{owner}/{repo}/pulls/{number}/comments":["create_comment"],
  "GET /repos/{owner}/{repo}/issues/{number}/comments":["list_comments"],
  "POST /repos/{owner}/{repo}/issues/{number}/comments":["create_comment"],
  "GET /repos/{owner}/{repo}/issues":["list_repo_issues"],
  "GET /repos/{owner}/{repo}/issues/{number}":["get_repo_issue_detail"],
  "POST /repos/{owner}/issues":["create_issue"],
  "PATCH /repos/{owner}/issues/{number}":["update_issue"],
  "GET /notifications":["list_user_notifications"],
  "GET /search/users":["search_users"],
  "GET /search/repositories":["search_open_source_repositories"]
};
const normalize=s=>s.replace(/\(\/(\{[^}]+\})\)/g,"/$1").replace(/^\/(?:api\/)?v5(?=\/)/,"").replace(/\{[^}]+\}/g,"{}");
const index=table=>new Map(Object.entries(table).map(([key,val])=>{const at=key.indexOf(" ");return [key.slice(0,at)+" "+normalize(key.slice(at+1)),val];}));
const li=index(local),ci=index(candidates);
const output=process.argv[3]||"audit-output";
await mkdir(output,{recursive:true});
let spec,sha256,sourceError;
try{
  const raw=await readFile(process.argv[2]);sha256=createHash("sha256").update(raw).digest("hex");spec=JSON.parse(raw);
  if(!spec.paths||typeof spec.paths!=="object")throw Error("Not an OpenAPI document");
}catch(e){sourceError=e.message;spec=null;}
let live,liveError;
try{
  const raw=await readFile(process.argv[4],"utf8");
  const messages=raw.trim().startsWith("{")?[JSON.parse(raw)]:raw.split(/\r?\n/).filter(l=>l.startsWith("data:")).map(l=>JSON.parse(l.slice(5).trim()));
  const message=messages.find(m=>Array.isArray(m?.result?.tools));
  if(!message)throw Error("No tools/list result (possibly requires PAT)");
  if(message.result.nextCursor)throw Error("Unauthenticated catalog paginated; not a complete live inventory");
  live=message.result.tools;
}catch(e){liveError=e.message;}
const inventory=live??baseline.map(name=>({name,inputSchema:{type:"object"}}));
const full=governedTools(inventory,{allowWrite:true,dynamicWrite:true});
const gatewayNames=new Set(full.map(t=>t.name));
const localNames=new Set([fileTool,profileTool,...repoTools].map(t=>t.name));
const toolRows=inventory.map(t=>({name:t.name,source:live?"live public catalog":"official source baseline",mapping:!gatewayNames.has(t.name)?"not mapped":localNames.has(t.name)?"local override":"dynamic forwarding"}));
for(const n of localNames)if(!inventory.some(t=>t.name===n))toolRows.push({name:n,source:"gateway",mapping:"REST extension"});
const methods=new Set(["get","post","put","patch","delete","head","options","trace"]);
const operations=[];
if(spec)for(const [path,definition] of Object.entries(spec.paths))for(const [verb,operation] of Object.entries(definition)){
  if(!methods.has(verb))continue;
  const key=verb.toUpperCase()+" "+normalize(path),direct=li.get(key)||[],candidate=ci.get(key)||[];
  operations.push({method:verb.toUpperCase(),path,operationId:operation.operationId??"",category:(operation.tags||[]).join(";"),local:direct.join(";"),upstream_candidate:candidate.join(";"),status:direct.length?"direct adapter":candidate.length?"upstream candidate":"not mapped"});
}
operations.sort((a,b)=>a.path.localeCompare(b.path)||a.method.localeCompare(b.method));
const counts=Object.fromEntries(["direct adapter","upstream candidate","not mapped"].map(k=>[k,operations.filter(x=>x.status===k).length]));
const csv=(rows,keys)=>[keys.join(","),...rows.map(r=>keys.map(k=>'"'+String(r[k]??"").replaceAll('"','""')+'"').join(","))].join("\n")+"\n";
await writeFile(output+"/rest-operations.csv",csv(operations,["method","path","operationId","category","local","upstream_candidate","status"]));
await writeFile(output+"/mcp-tools.csv",csv(toolRows,["name","source","mapping"]));
const summary={generatedAt:new Date().toISOString(),swagger:{url:"https://gitee.com/api/v5/swagger_doc.json",version:spec?.info?.version??null,sha256:sha256??null,paths:spec?Object.keys(spec.paths).length:null,operations:spec?operations.length:null,status:spec?"downloaded":"unavailable",error:sourceError??null},mcp:{source:live?"live unauthenticated catalog":"official source baseline",sourceUrl:"https://gitee.com/oschina/mcp-gitee/blob/master/main.go",upstreamTools:inventory.length,fullConsentTools:full.length,forwarded:toolRows.filter(r=>r.mapping==="dynamic forwarding").length,overridden:toolRows.filter(r=>r.mapping==="local override").length,extensions:toolRows.filter(r=>r.mapping==="REST extension").length,unmapped:toolRows.filter(r=>r.mapping==="not mapped").length,liveError:liveError??null},rest:spec?counts:null,unmatchedLocalPaths:spec?Object.keys(local).filter(k=>!operations.some(o=>o.method+" "+normalize(o.path)===k.split(" ")[0]+" "+normalize(k.slice(k.indexOf(" ")+1)))):[],note:"REST candidates are potential correspondences, not verified implementations. Direct adapter matches are operation-level, not full parameter coverage (contents only supports a single UTF-8 file, not directory listing). No authenticated upstream calls or writes are performed by this audit."};
await writeFile(output+"/summary.json",JSON.stringify(summary,null,2)+"\n");
console.log(JSON.stringify(summary,null,2));
console.log("Contents operations:",JSON.stringify(operations.filter(o=>o.path.includes("/contents"))));
console.log("Category totals:",JSON.stringify(Object.fromEntries([...new Set(operations.map(o=>o.category))].sort().map(c=>[c,operations.filter(o=>o.category===c).length]))));
if(!spec)process.exitCode=1;
if(summary.mcp.unmapped)process.exitCode=1;
