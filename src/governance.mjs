import {boundedBody,digest,reply,SCOPE} from "./core.mjs";
import {FILE_TOOL,fileTool,readFileContent,fileURL} from "./file.mjs";
import {repoTools,repoToolNames,isRepoRead,validateRepoCall,executeRepoCall} from "./repo-write.mjs";
import {activeGrant,forwardGrant,openSession} from "./grant.mjs";
const READ=new Set("list_user_repos get_file_content list_releases search_open_source_repositories search_files_by_content compare_branches_tags list_repo_pulls get_pull_detail get_diff_files list_comments get_repo_issue_detail list_repo_issues get_user_info search_users list_user_notifications".split(" "));
const WRITE=new Set("create_repo fork_repository create_release merge_pull create_pull update_pull manage_pull_review create_comment create_issue update_issue".split(" "));
const ADDITIVE=new Set("create_repo fork_repository create_release create_pull create_comment create_issue".split(" "));
export const PROFILE="gateway_get_profile";
const object=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const auth=[{type:"oauth2",scopes:[SCOPE]}];
export const profileTool={name:PROFILE,description:"Return the current authenticated Gitee account. No account selector is accepted.",inputSchema:{type:"object",properties:{},additionalProperties:false},outputSchema:{type:"object",properties:{id:{type:"string",minLength:1,pattern:"\\S"},name:{type:"string"},nickname:{type:"string"}},required:["id"],additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false,idempotentHint:true},securitySchemes:auth,_meta:{"openai/profile":true,securitySchemes:auth}};
export function allowedTool(name,grant){return name===PROFILE||READ.has(name)||isRepoRead(name)||(repoToolNames.has(name)&&grant?.allowWrite===true)||(grant?.allowWrite===true&&WRITE.has(name));}
export function governedTools(tools,grant,includeProfile=true){
  if(!Array.isArray(tools))throw Error("invalid tools");
  const seen=new Set();const safe=[];
  for(const t of tools){
    if(!object(t)||t.name===PROFILE||t.name===FILE_TOOL||repoToolNames.has(t.name)||!allowedTool(t.name,grant)||seen.has(t.name)||typeof t.description!=="string"||!object(t.inputSchema)||t.inputSchema.type!=="object")continue;
    seen.add(t.name);
    const read=READ.has(t.name);
    safe.push({name:t.name,description:t.description,inputSchema:t.inputSchema,...(object(t.outputSchema)&&t.outputSchema.type==="object"?{outputSchema:t.outputSchema}:{}),annotations:{readOnlyHint:read,destructiveHint:!read&&!ADDITIVE.has(t.name),openWorldHint:true,idempotentHint:read},securitySchemes:auth,_meta:{securitySchemes:auth}});
  }
  if(includeProfile)safe.push(fileTool,profileTool,...repoTools.filter(t=>allowedTool(t.name,grant)));
  return safe;
}
function rpc(id,result,error,headers={}){
  const h=new Headers(headers);h.set("content-type","application/json");h.set("cache-control","no-store");h.delete("content-length");
  return new Response(JSON.stringify({jsonrpc:"2.0",id:id??null,...(error?{error}:{result})}),{headers:h});
}
const rpcError=(id,code,message)=>rpc(id,null,{code,message});
export async function loadProfile(pat,fetcher=fetch){
  // Never put the PAT in a query string. Fixed origin; no redirects.
  const r=await fetcher("https://gitee.com/api/v5/user",{headers:{authorization:"Bearer "+pat,accept:"application/json"},redirect:"manual"});
  if(!r.ok){await r.body?.cancel();throw Error("Gitee profile unavailable");}
  const bytes=await boundedBody(r,256*1024);if(!bytes)throw Error("Profile too large");
  const data=JSON.parse(new TextDecoder().decode(bytes));
  const id=typeof data.id==="number"&&Number.isSafeInteger(data.id)&&data.id>0?String(data.id):typeof data.id==="string"&&/^[1-9][0-9]{0,31}$/.test(data.id)?data.id:null;
  if(!id)throw Error("Missing immutable account ID");
  const opaque=Array.from(await digest("gitee:account:v1:"+id),b=>b.toString(16).padStart(2,"0")).join("");
  return {id:"gitee_"+opaque,...(typeof data.name==="string"&&data.name.trim()?{name:data.name.slice(0,200)}:{}),...(typeof data.login==="string"&&data.login.trim()?{nickname:data.login.slice(0,200)}:{})};
}
async function catalogMessage(response,id){
  const type=response.headers.get("content-type")||"";
  if(type.includes("application/json")){
    const bytes=await boundedBody(response,2*1024*1024);if(!bytes)throw Error("Catalog too large");
    const msg=JSON.parse(new TextDecoder().decode(bytes));
    if(msg?.id!==id||msg.jsonrpc!=="2.0")throw Error("Invalid response ID");
    return msg;
  }
  if(!type.includes("text/event-stream")||!response.body)throw Error("Invalid catalog content type");
  const reader=response.body.getReader(),decoder=new TextDecoder();let buf="",count=0,timer;
  const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("Catalog timeout")),15000);});
  try{
    for(;;){
      const {done,value}=await Promise.race([reader.read(),deadline]);if(done)break;
      count+=value.byteLength;if(count>2*1024*1024)throw Error("Catalog too large");
      buf+=decoder.decode(value,{stream:true});
      let match;
      while((match=/\r?\n\r?\n/.exec(buf))){
        const event=buf.slice(0,match.index);buf=buf.slice(match.index+match[0].length);
        const data=event.split(/\r?\n/).filter(s=>s.startsWith("data:")).map(s=>s.slice(5).replace(/^ /,"")).join("\n");
        if(!data)continue;
        const msg=JSON.parse(data);if(msg?.id===id&&msg.jsonrpc==="2.0")return msg;
      }
    }
    throw Error("Catalog response missing");
  }finally{clearTimeout(timer);reader.cancel().catch(()=>{});}
}
export async function governedMcp(request,grant,kv,origin,fetcher=fetch){
  if(!await activeGrant(grant,kv))return reply(401,"Authorization expired or revoked",{"www-authenticate":'Bearer error="invalid_token", resource_metadata="'+origin+'/.well-known/oauth-protected-resource/mcp"'});
  if(request.method!=="POST")return forwardGrant(request,grant,kv,fetcher);
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type")||""))return reply(415,"Expected application/json");
  let m;
  try{const bytes=await boundedBody(request.clone());if(!bytes)return reply(413,"Request too large");m=JSON.parse(new TextDecoder().decode(bytes));}catch{return rpcError(null,-32700,"Parse error");}
  if(!object(m)||m.jsonrpc!=="2.0"||typeof m.method!=="string")return rpcError(null,-32600,"Invalid request");
  if(!["initialize","notifications/initialized","notifications/cancelled","ping","tools/list","tools/call"].includes(m.method))return rpcError(m.id,-32601,"Method not exposed by gateway");
  if(m.method==="tools/call"){
    const args=m.params?.arguments??{};
    if(!Object.hasOwn(m,"id")||!object(m.params)||!object(args)||!allowedTool(m.params.name,grant))return rpcError(m.id,-32602,"Tool unavailable or not authorized");
    if(repoToolNames.has(m.params.name)){
      try{validateRepoCall(m.params.name,args);}catch{return rpcError(m.id,-32602,"Invalid repository arguments");}
      const session=request.headers.get("mcp-session-id");
      if(session!==null){try{await openSession(session,grant.sessionKey);}catch{return reply(404,"Unknown MCP session");}}
      try{const data=await executeRepoCall(m.params.name,args,grant.pat,fetcher);return rpc(m.id,{content:[{type:"text",text:JSON.stringify(data)}],structuredContent:data,isError:false});}
      catch(e){return rpc(m.id,{content:[{type:"text",text:e instanceof Error && /^(Gitee API |Write outcome |Response too large|Unexpected |Unable to |Direct commits |Protected branch|Branch head changed)/.test(e.message)?e.message:"Repository operation failed; inspect repository before retrying"}],isError:true});}
    }
    if(m.params.name===FILE_TOOL){
      try{fileURL(args);}catch{return rpcError(m.id,-32602,"Invalid repository, file path or ref");}
      const session=request.headers.get("mcp-session-id");
      if(session!==null){try{await openSession(session,grant.sessionKey);}catch{return reply(404,"Unknown MCP session");}}
      try{const data=await readFileContent(args,grant.pat,fetcher);return rpc(m.id,{content:[{type:"text",text:data.file_content}],structuredContent:data,isError:false});}
      catch{return rpc(m.id,{content:[{type:"text",text:"Unable to read this UTF-8 file (check repository access, path, ref and size)."}],isError:true});}
    }
    if(m.params.name===PROFILE){
      if(Object.keys(args).length)return rpcError(m.id,-32602,"Profile takes no arguments");
      const session=request.headers.get("mcp-session-id");
      if(session!==null){try{await openSession(session,grant.sessionKey);}catch{return reply(404,"Unknown MCP session");}}
      try{const profile=await loadProfile(grant.pat,fetcher);return rpc(m.id,{content:[{type:"text",text:JSON.stringify(profile)}],structuredContent:profile,isError:false});}
      catch{return rpc(m.id,{content:[{type:"text",text:"Gitee account identity unavailable. Check PAT user_info permission or reconnect."}],isError:true});}
    }
  }
  const response=await forwardGrant(request,grant,kv,fetcher);
  if(!response.ok||!["tools/list","initialize"].includes(m.method))return response;
  try{
    const msg=await catalogMessage(response,m.id);
    if(msg.error)return rpc(m.id,null,{code:-32603,message:"Upstream MCP request failed"},response.headers);
    if(!object(msg.result))throw Error("Invalid result");
    if(m.method==="tools/list"){
      const tools=governedTools(msg.result.tools,grant,!m.params?.cursor);
      return rpc(m.id,{tools,...(typeof msg.result.nextCursor==="string"?{nextCursor:msg.result.nextCursor}:{})},null,response.headers);
    }
    const protocolVersion=msg.result.protocolVersion;
    if(typeof protocolVersion!=="string")throw Error("Missing protocol version");
    return rpc(m.id,{protocolVersion,serverInfo:{name:"OpenaiMCP-Gitee",version:"0.3.3"},capabilities:{tools:{}},instructions:"Use only authorized Gitee tools. Read-only by default; writes require explicit consent. Confirm target repository and consequential changes before writing."},null,response.headers);
  }catch{return rpcError(m.id,-32603,"Invalid or unavailable upstream MCP response");}
}
