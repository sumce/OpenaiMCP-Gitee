import {boundedBody,digest,reply,SCOPE} from "./core.mjs";
import {FILE_TOOL,fileTool,readFileContent,fileURL} from "./file.mjs";
import {repoTools,repoToolNames,isRepoRead,validateRepoCall,executeRepoCall} from "./repo-write.mjs";
import {activeGrant,forwardGrant,openSession} from "./grant.mjs";
import {object,validName,upstreamAllowed,mapUpstream,collectCatalog} from "./catalog.mjs";
export const PROFILE="gateway_get_profile";
const auth=[{type:"oauth2",scopes:[SCOPE]}];
export const profileTool={name:PROFILE,description:"Return the current authenticated Gitee account. No account selector is accepted.",inputSchema:{type:"object",properties:{},additionalProperties:false},outputSchema:{type:"object",properties:{id:{type:"string",minLength:1,pattern:"\\S"},name:{type:"string"},nickname:{type:"string"}},required:["id"],additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false,idempotentHint:true},securitySchemes:auth,_meta:{"openai/profile":true,securitySchemes:auth}};
const localName=name=>name===PROFILE||name===FILE_TOOL||repoToolNames.has(name);
export function allowedTool(name,grant){
  return name===PROFILE||name===FILE_TOOL||isRepoRead(name)||(repoToolNames.has(name)&&grant?.allowWrite===true);
}
export function governedTools(tools,grant,includeLocal=true){
  if(!Array.isArray(tools))throw Error("invalid tools");
  const seen=new Set(),safe=[];
  for(const t of tools){
    if(!object(t)||localName(t.name)||seen.has(t.name)||!upstreamAllowed(t,grant))continue;
    seen.add(t.name);safe.push(mapUpstream(t,auth));
  }
  if(includeLocal)safe.push(fileTool,profileTool,...repoTools.filter(t=>allowedTool(t.name,grant)));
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
async function discover(request,grant,kv,fetcher,firstId){
  let session=request.headers.get("mcp-session-id");
  const signal=AbortSignal.any([request.signal,AbortSignal.timeout(20000)]);
  const catalog=await collectCatalog(async(cursor,page)=>{
    const id=page===0&&firstId!==undefined?firstId:crypto.randomUUID();
    const headers=new Headers(request.headers);headers.delete("content-length");headers.set("accept","application/json, text/event-stream");
    if(session!==null)headers.set("mcp-session-id",session);
    const query=new Request(request.url,{method:"POST",headers,signal,body:JSON.stringify({jsonrpc:"2.0",id,method:"tools/list",params:cursor?{cursor}:{}})});
    const r=await forwardGrant(query,grant,kv,fetcher);
    if(!r.ok){await r.body?.cancel();throw Error("Upstream catalog unavailable");}
    const msg=await catalogMessage(r,id);
    if(msg.error)throw Error("Upstream catalog rejected");
    session=r.headers.get("mcp-session-id")??session;
    return {result:msg.result,headers:r.headers};
  });
  return {...catalog,session};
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
    if(!Object.hasOwn(m,"id")||!object(m.params)||!object(args)||!validName(m.params.name)||(localName(m.params.name)&&!allowedTool(m.params.name,grant)))return rpcError(m.id,-32602,"Tool unavailable or not authorized");
    if(!localName(m.params.name)){
      const incoming=request.headers.get("mcp-session-id");
      if(incoming!==null){try{await openSession(incoming,grant.sessionKey);}catch{return reply(404,"Unknown MCP session");}}
      let catalog;try{catalog=await discover(request,grant,kv,fetcher);}catch{return rpcError(m.id,-32603,"Unable to verify current upstream tool catalog");}
      const tool=catalog.tools.find(t=>t.name===m.params.name);
      if(!upstreamAllowed(tool,grant))return rpcError(m.id,-32602,"Tool unavailable or not authorized; refresh tools or renew write consent");
      const headers=new Headers(request.headers);
      if(catalog.session!==null)headers.set("mcp-session-id",catalog.session);
      return forwardGrant(new Request(request,{headers}),grant,kv,fetcher);
    }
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
  if(m.method==="tools/list"){
    if(!Object.hasOwn(m,"id")||m.params?.cursor)return rpcError(m.id,-32602,"Invalid catalog cursor; request a fresh complete list");
    const incoming=request.headers.get("mcp-session-id");
    if(incoming!==null){try{await openSession(incoming,grant.sessionKey);}catch{return reply(404,"Unknown MCP session");}}
    try{const c=await discover(request,grant,kv,fetcher,m.id);const headers=new Headers(c.headers);if(c.session!==null)headers.set("mcp-session-id",c.session);return rpc(m.id,{tools:governedTools(c.tools,grant)},null,headers);}
    catch{return rpcError(m.id,-32603,"Upstream catalog unavailable or exceeds safe discovery limits");}
  }
  const response=await forwardGrant(request,grant,kv,fetcher);
  if(!response.ok||m.method!=="initialize")return response;
  try{
    const msg=await catalogMessage(response,m.id);
    if(msg.error)return rpc(m.id,null,{code:-32603,message:"Upstream MCP request failed"},response.headers);
    if(!object(msg.result))throw Error("Invalid result");
    const protocolVersion=msg.result.protocolVersion;
    if(typeof protocolVersion!=="string")throw Error("Missing protocol version");
    return rpc(m.id,{protocolVersion,serverInfo:{name:"OpenaiMCP-Gitee",version:"0.4.0"},capabilities:{tools:{...(msg.result.capabilities?.tools?.listChanged===true?{listChanged:true}:{})}},instructions:"Use only authorized Gitee tools. Read-only by default; writes require explicit consent. Confirm target repository and consequential changes before writing."},null,response.headers);
  }catch{return rpcError(m.id,-32603,"Invalid or unavailable upstream MCP response");}
}
