import {boundedBody,SCOPE} from "./core.mjs";
import {fileURL} from "./file.mjs";
const str=(description)=>({type:"string",description});
const owner=str("Repository namespace"),repo=str("Repository path");
const branch=str("Explicit target branch; use a dedicated fix branch, not the default branch.");
const auth=[{type:"oauth2",scopes:[SCOPE]}];
function tool(name,description,properties,required,read,destructive){
  return {name,description,inputSchema:{type:"object",properties,required,additionalProperties:false},
    annotations:{readOnlyHint:read,destructiveHint:destructive,openWorldHint:true,idempotentHint:read},securitySchemes:auth,_meta:{securitySchemes:auth}};
}
export const repoTools=[
  tool("list_repo_branches","List repository branches and their head commit SHAs.",{owner,repo,page:{type:"integer",minimum:1},per_page:{type:"integer",minimum:1,maximum:100}},["owner","repo"],true,false),
  tool("create_branch","Create a new branch from an explicit source branch, tag or commit SHA. Confirm the repository and branch before calling.",{owner,repo,branch_name:str("New branch name"),refs:str("Source branch, tag, or commit SHA")},["owner","repo","branch_name","refs"],false,false),
  tool("commit_file","Create or update one UTF-8 text file and commit it to an explicitly selected non-default branch. For update, read the file first and supply its blob sha; do not use a commit SHA. Confirm the intended changes before calling.",{owner,repo,branch,path:str("Repository-relative file path"),action:{type:"string",enum:["create","update"]},file_content:str("Complete new UTF-8 file text"),message:str("Commit message"),sha:str("Required existing file blob SHA for update; omitted for create")},["owner","repo","branch","path","action","file_content","message"],false,true),
  tool("commit_files","Submit multiple text file creates/updates in one commit using Gitee's multi-file commits API. Use a dedicated non-default branch and specify its last observed head. Update actions may include the file's last commit ID (not blob SHA). Confirm the intended changes before calling.",{owner,repo,branch,expected_head:str("Last observed branch head commit SHA"),message:str("Commit message"),files:{type:"array",minItems:1,maxItems:20,items:{type:"object",properties:{action:{type:"string",enum:["create","update"]},path:str("Repository-relative file path"),file_content:str("Complete new UTF-8 text"),last_commit_id:str("Optional last commit ID for this file, not blob SHA")},required:["action","path","file_content"],additionalProperties:false}}},["owner","repo","branch","expected_head","message","files"],false,true)
];
export const repoToolNames=new Set(repoTools.map(t=>t.name));
export const isRepoRead=name=>name==="list_repo_branches";
const obj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const keys=(x,allowed)=>obj(x)&&Object.keys(x).every(k=>allowed.includes(k));
const seg=s=>typeof s==="string"&&/^[A-Za-z0-9_.-]{1,128}$/.test(s)&&s!=="."&&s!=="..";
const sha=s=>typeof s==="string"&&/^[0-9a-f]{40}$/i.test(s);
function ref(s){
  return typeof s==="string"&&s.length<=255&&/^[A-Za-z0-9_./-]+$/.test(s)&&!s.startsWith("-")&&!s.includes("..")&&!s.includes("//")&&!s.endsWith(".")&&!s.endsWith("/")&&s.split("/").every(x=>x&&!x.startsWith(".")&&!x.endsWith(".lock"));
}
function invalid(){throw new Error("Invalid repository tool arguments");}
const textBytes=s=>new TextEncoder().encode(s);
function fileText(s){if(typeof s!=="string"||s.includes("\0")||textBytes(s).length>256*1024)invalid();return s;}
function message(s){if(typeof s!=="string"||!s.trim()||s.length>2000||s.includes("\0"))invalid();return s;}
function baseURL(a){if(!obj(a)||!seg(a.owner)||!seg(a.repo))invalid();return "https://gitee.com/api/v5/repos/"+encodeURIComponent(a.owner)+"/"+encodeURIComponent(a.repo);}
function b64(s){const a=textBytes(s);let out="";for(let i=0;i<a.length;i+=8192)out+=String.fromCharCode(...a.subarray(i,i+8192));return btoa(out);}
async function api(url,pat,fetcher,method="GET",body){
  let r;try{r=await fetcher(url,{method,headers:{authorization:"Bearer "+pat,accept:"application/json",...(body?{"content-type":"application/json"}:{})},redirect:"manual",signal:AbortSignal.timeout(20000),...(body?{body:JSON.stringify(body)}:{})});}
  catch{throw Error(method==="GET"?"Gitee API unavailable":"Write outcome unknown; inspect the branch before retrying");}
  if(!r.ok){await r.body?.cancel();throw Error("Gitee API returned HTTP "+r.status+(method==="GET"?"":"; inspect permissions, branch and current contents before retrying"));}
  const bytes=await boundedBody(r,2*1024*1024);
  if(!bytes)throw Error("Response too large; check repository state");
  try{return JSON.parse(new TextDecoder().decode(bytes));}catch{throw Error("Unexpected Gitee response; check repository state");}
}
export function validateRepoCall(name,a){
  baseURL(a);
  if(name==="list_repo_branches"){
    if(!keys(a,["owner","repo","page","per_page"])||a.page!==undefined&&(!Number.isSafeInteger(a.page)||a.page<1)||a.per_page!==undefined&&(!Number.isInteger(a.per_page)||a.per_page<1||a.per_page>100))invalid();
  }else if(name==="create_branch"){
    if(!keys(a,["owner","repo","branch_name","refs"])||!ref(a.branch_name)||!ref(a.refs))invalid();
  }else if(name==="commit_file"){
    if(!keys(a,["owner","repo","branch","path","action","file_content","message","sha"])||!ref(a.branch)||!["create","update"].includes(a.action)||a.action==="update"&&!sha(a.sha)||a.action==="create"&&a.sha!==undefined)invalid();
    fileURL({owner:a.owner,repo:a.repo,path:a.path});fileText(a.file_content);message(a.message);
  }else if(name==="commit_files"){
    if(!keys(a,["owner","repo","branch","expected_head","message","files"])||!ref(a.branch)||!sha(a.expected_head)||!Array.isArray(a.files)||a.files.length<1||a.files.length>20)invalid();
    message(a.message);let total=0;const paths=new Set();
    for(const f of a.files){
      if(!keys(f,["action","path","file_content","last_commit_id"])||!["create","update"].includes(f.action)||f.last_commit_id!==undefined&&(f.action!=="update"||!sha(f.last_commit_id))||paths.has(f.path))invalid();
      fileURL({owner:a.owner,repo:a.repo,path:f.path});total+=textBytes(fileText(f.file_content)).length;paths.add(f.path);
    }
    if(total>512*1024)invalid();
  }else invalid();
}
async function writableBranch(a,base,pat,fetcher){
  const info=await api(base,pat,fetcher);
  if(!ref(info?.default_branch))throw Error("Unable to determine default branch; no write attempted");
  if(a.branch===info.default_branch)throw Error("Direct commits to the default branch are blocked; create a fix branch first");
  const current=await api(base+"/branches/"+encodeURIComponent(a.branch),pat,fetcher);
  if(current?.name!==a.branch||!sha(current?.commit?.sha))throw Error("Unable to verify target branch; no write attempted");
  if(current.protected===true)throw Error("Protected branch; no write attempted");
  if(a.expected_head&&current.commit.sha.toLowerCase()!==a.expected_head.toLowerCase())throw Error("Branch head changed; inspect latest code before committing");
  return current.commit.sha;
}
export async function executeRepoCall(name,a,pat,fetcher=fetch){
  validateRepoCall(name,a);const base=baseURL(a);
  if(name==="list_repo_branches"){
    const u=new URL(base+"/branches");u.searchParams.set("page",String(a.page??1));u.searchParams.set("per_page",String(a.per_page??30));
    const data=await api(u.href,pat,fetcher);if(!Array.isArray(data))throw Error("Unexpected branch response");
    return {branches:data.filter(x=>typeof x?.name==="string").map(x=>({name:x.name,...(sha(x.commit?.sha)?{head_sha:x.commit.sha}:{}),...(typeof x.protected==="boolean"?{protected:x.protected}:{})})),page:a.page??1,per_page:a.per_page??30};
  }
  if(name==="create_branch"){
    const data=await api(base+"/branches",pat,fetcher,"POST",{branch_name:a.branch_name,refs:a.refs});
    if(data?.name!==a.branch_name)throw Error("Unexpected create branch response; inspect repository before retrying");
    return {branch:data.name,...(sha(data.commit?.sha)?{head_sha:data.commit.sha}:{}),created:true};
  }
  const previous=await writableBranch(a,base,pat,fetcher);
  let data;
  if(name==="commit_file"){
    const u=fileURL({owner:a.owner,repo:a.repo,path:a.path});
    data=await api(u.href,pat,fetcher,a.action==="create"?"POST":"PUT",{branch:a.branch,content:b64(a.file_content),message:a.message,...(a.action==="update"?{sha:a.sha}:{})});
  }else{
    // One API call, no automatic retry and no fallback to partial per-file writes.
    data=await api(base+"/commits",pat,fetcher,"POST",{branch:a.branch,message:a.message,actions:a.files.map(f=>({action:f.action,path:f.path,content:f.file_content,encoding:"text",...(f.last_commit_id?{last_commit_id:f.last_commit_id}:{})}))});
  }
  const commit=data?.commit?.sha??data?.sha??data?.id;
  if(!sha(commit))throw Error("Unexpected commit response; inspect repository before retrying");
  return {branch:a.branch,commit_sha:commit,previous_head:previous,files_changed:name==="commit_file"?1:a.files.length};
}
