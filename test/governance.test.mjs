import {test} from "node:test";
import assert from "node:assert/strict";
import {allowedClientId} from "../src/client.mjs";
import {allowedTool,governedTools,loadProfile,governedMcp,PROFILE} from "../src/governance.mjs";
import {upstreamAllowed} from "../src/catalog.mjs";
import {newGrant,randomCode} from "../src/grant.mjs";
const tok="test_pat_for_account_a";
test("CIMD allowlist rejects arbitrary fetch targets",()=>{
  for(const x of ["https://chatgpt.com/oauth/client.json","https://chatgpt.com/oauth/abc_1/client.json","opaque-123"])assert.equal(allowedClientId(x),true,x);
  for(const x of ["https://evil.example/oauth/client.json","https://chatgpt.com.evil.example/oauth/client.json","https://chatgpt.com/oauth/client.json?x=1","https://user@chatgpt.com/oauth/client.json","http://chatgpt.com/oauth/client.json","https://127.0.0.1/client.json",null])assert.equal(allowedClientId(x),false,String(x));
});
test("dynamic catalog and legacy grant policy",()=>{
  const tool=(name,annotations)=>({name,description:"x",inputSchema:{type:"object"},annotations,_meta:{"openai/profile":true}});
  const defaults={readOnlyHint:false,destructiveHint:true,idempotentHint:false,openWorldHint:true};
  const input=[tool("list_user_repos",defaults),tool("merge_pull",{readOnlyHint:true}),tool("future_unknown"),tool("future_read",{readOnlyHint:true}),tool(PROFILE),tool("list_user_repos")];
  const list=governedTools(input,{});assert.deepEqual(list.map(t=>t.name),["list_user_repos","future_read","get_file_content",PROFILE,"list_repo_branches"]);
  assert.equal(list[0]._meta["openai/profile"],undefined);assert.equal(list[3]._meta["openai/profile"],true);
  const legacy=governedTools(input,{allowWrite:true});assert.equal(legacy[1].annotations.destructiveHint,true);
  assert.ok(!legacy.some(t=>t.name==="future_unknown"));
  const full=governedTools(input,{allowWrite:true,dynamicWrite:true});
  assert.equal(full.find(t=>t.name==="future_unknown").annotations.destructiveHint,true);
  assert.equal(upstreamAllowed(undefined,{allowWrite:true,dynamicWrite:true}),false);
  assert.equal(upstreamAllowed(tool("get_user_info",defaults),{}),true);
  assert.equal(upstreamAllowed(tool("future_unknown",defaults),{}),false);
  assert.equal(upstreamAllowed(tool("get_user_info",{readOnlyHint:false,destructiveHint:true,idempotentHint:true,openWorldHint:true}),{}),false);
  assert.equal(upstreamAllowed(tool("future_conflict",{readOnlyHint:true,destructiveHint:true}),{}),false);
});
test("stable profile uses authenticated numeric ID, not PAT or display name",async()=>{
  const fetcher=(id,name)=>async(url,init)=>{assert.equal(url,"https://gitee.com/api/v5/user");assert.equal(init.redirect,"manual");return Response.json({id,name,login:name,email:"private@example.com"});};
  const a=await loadProfile(tok,fetcher(123,"old")),b=await loadProfile("another_pat_for_account",fetcher("123","new")),c=await loadProfile(tok,fetcher(124,"old"));
  assert.equal(a.id,b.id);assert.notEqual(a.id,c.id);assert.equal(a.email,undefined);
  await assert.rejects(loadProfile(tok,fetcher(null,"missing")));
});
test("SSE catalog normalization retains only reviewed tools",async()=>{
  const g=await newGrant(tok,randomCode());
  const request=new Request("https://gateway.example/mcp",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:9,method:"tools/list"})});
  const response=await governedMcp(request,g,{get:async()=>null},"https://gateway.example",async()=>new Response("event: message\r\ndata: "+JSON.stringify({jsonrpc:"2.0",id:9,result:{tools:[{name:"get_file_content",description:"read",inputSchema:{type:"object"}}]}})+"\r\n\r\n",{headers:{"content-type":"text/event-stream"}}));
  assert.deepEqual((await response.json()).result.tools.map(t=>t.name),["get_file_content",PROFILE,"list_repo_branches"]);
});
