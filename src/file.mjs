import {boundedBody,SCOPE} from "./core.mjs";
export const FILE_TOOL="get_file_content";
const auth=[{type:"oauth2",scopes:[SCOPE]}];
export const fileTool={name:FILE_TOOL,description:"Read a single text file from a Gitee repository using the current user's permissions. Returns decoded UTF-8 file text, never a directory or binary file.",inputSchema:{type:"object",properties:{owner:{type:"string",description:"Repository namespace"},repo:{type:"string",description:"Repository path"},path:{type:"string",description:"File path relative to repository root"},ref:{type:"string",description:"Branch, tag or commit; omit for default branch"}},required:["owner","repo","path"],additionalProperties:false},outputSchema:{type:"object",properties:{path:{type:"string"},file_content:{type:"string"},sha:{type:"string"},size:{type:"integer",minimum:0}},required:["path","file_content","size"],additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:true,idempotentHint:true},securitySchemes:auth,_meta:{securitySchemes:auth}};
const MAX_FILE=256*1024;
const segment=s=>typeof s==="string"&&s.length<=128&&/^[A-Za-z0-9_.-]+$/.test(s)&&s!=="."&&s!=="..";
export function fileURL(args){
  if(!args||Object.keys(args).some(k=>!["owner","repo","path","ref"].includes(k))||!segment(args.owner)||!segment(args.repo)||typeof args.path!=="string"||!args.path||args.path.length>1024)throw Error("Invalid repository or file path");
  const parts=args.path.split("/");
  if(parts.some(p=>!p||p==="."||p===".."||/[\\\x00-\x1f\x7f]/.test(p)))throw Error("Invalid file path");
  const url=new URL("https://gitee.com/api/v5/repos/"+encodeURIComponent(args.owner)+"/"+encodeURIComponent(args.repo)+"/contents/"+parts.map(encodeURIComponent).join("/"));
  if(args.ref!==undefined){if(typeof args.ref!=="string"||!args.ref||args.ref.length>256||/[\x00-\x1f\x7f]/.test(args.ref))throw Error("Invalid ref");url.searchParams.set("ref",args.ref);}
  return url;
}
export async function readFileContent(args,pat,fetcher=fetch){
  const url=fileURL(args);
  let r;
  try{r=await fetcher(url.href,{headers:{authorization:"Bearer "+pat,accept:"application/json"},redirect:"manual",signal:AbortSignal.timeout(15000)});}catch{throw Error("Gitee file API unavailable");}
  if(!r.ok){await r.body?.cancel();throw Error(r.status===404?"File not found or not accessible":r.status===401||r.status===403?"Gitee denied access to file":r.status===429?"Gitee rate limit reached":"Gitee file API unavailable");}
  const raw=await boundedBody(r,512*1024);
  if(!raw)throw Error("File response too large");
  const data=JSON.parse(new TextDecoder().decode(raw));
  if(!data||Array.isArray(data)||data.type!=="file"||data.encoding!=="base64"||typeof data.content!=="string")throw Error("Expected a single Base64 file");
  if(Number.isInteger(data.size)&&data.size>MAX_FILE)throw Error("File exceeds 256 KiB limit");
  const encoded=data.content.replace(/\s/g,"");
  if(encoded.length>Math.ceil(MAX_FILE/3)*4||!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)||encoded.length%4!==0)throw Error("Invalid or oversized Base64 content");
  const bytes=Uint8Array.from(atob(encoded),x=>x.charCodeAt(0));
  if(bytes.length>MAX_FILE||Number.isInteger(data.size)&&data.size!==bytes.length)throw Error("Incomplete or oversized file");
  let decoded;try{decoded=new TextDecoder("utf-8",{fatal:true}).decode(bytes);}catch{throw Error("File is not UTF-8 text");}
  if(decoded.includes("\0"))throw Error("Binary files are unsupported");
  // Do not name the inner JSON property "content": some MCP clients misinterpret it.
  return {path:args.path,file_content:decoded,size:bytes.length,...(typeof data.sha==="string"&&/^[a-f0-9]{40,64}$/i.test(data.sha)?{sha:data.sha}:{})};
}
