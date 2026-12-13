import {test} from "node:test";
import assert from "node:assert/strict";
import {governedMcp} from "../src/governance.mjs";
import {collectCatalog} from "../src/catalog.mjs";
import {newGrant,randomCode,sealSession} from "../src/grant.mjs";
const origin="https://gateway.example",pat="test_pat_for_account_a",kv={get:async()=>null};
const tool=(name,annotations)=>({name,inputSchema:{type:"object",properties:{q:{type:"string"}}},annotations,outputSchema:{type:"object",properties:{ok:{type:"boolean"}}}});
const rpc=(method,params={},session)=>new Request(origin+"/mcp",{method:"POST",headers:{"content-type":"application/json",...(session?{"mcp-session-id":session}:{})},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})});
const call=(name,session)=>rpc("tools/call",{name,arguments:{q:"test"}},session);
test("collect all pages and reject invalid catalogs",async()=>{
  const p=await collectCatalog(async(cursor)=>({result:cursor?{tools:[tool("new_tool")]}:{tools:[tool("first")],nextCursor:"p2"}}));
  assert.deepEqual(p.tools.map(x=>x.name),["first","new_tool"]);
  await assert.rejects(collectCatalog(async()=>({result:{tools:[tool("a")],nextCursor:"again"}})),/duplicate/);
  await assert.rejects(collectCatalog(async()=>({result:{tools:[],nextCursor:"again"}})),/cursor/);
  await assert.rejects(collectCatalog(async(_,n)=>({result:{tools:[],nextCursor:String(n)}})),/pagination/);
  await assert.rejects(collectCatalog(async()=>({result:{tools:[{name:"bad"}]}})),/Invalid/);
});
test("new tools and changed risk are enforced dynamically",async()=>{
  const g=await newGrant(pat,randomCode());let sent=[];let entries=[tool("new_read",{readOnlyHint:true}),tool("new_write"),tool("get_file_content")];
  const fetcher=async(url,init)=>{
    assert.equal(url,"https://api.gitee.com/mcp");assert.equal(init.headers.get("authorization"),"Bearer "+pat);
    const m=JSON.parse(new TextDecoder().decode(init.body));sent.push(m.method+":"+(m.params?.name||""));
    return Response.json({jsonrpc:"2.0",id:m.id,result:m.method==="tools/list"?{tools:entries}:{content:[{type:"text",text:"ok"}]}});
  };
  let r=await governedMcp(rpc("tools/list"),g,kv,origin,fetcher);let list=(await r.json()).result.tools;
  assert.ok(list.some(t=>t.name==="new_read"));assert.ok(!list.some(t=>t.name==="new_write"));assert.equal(list.filter(t=>t.name==="get_file_content").length,1);
  assert.deepEqual(list.find(t=>t.name==="new_read").inputSchema,entries[0].inputSchema);
  sent=[];r=await governedMcp(call("new_read"),g,kv,origin,fetcher);assert.equal((await r.json()).result.content[0].text,"ok");assert.deepEqual(sent,["tools/list:","tools/call:new_read"]);
  sent=[];r=await governedMcp(call("new_write"),g,kv,origin,fetcher);assert.equal((await r.json()).error.code,-32602);assert.deepEqual(sent,["tools/list:"]);
  g.allowWrite=true;sent=[];r=await governedMcp(call("new_write"),g,kv,origin,fetcher);assert.equal((await r.json()).error.code,-32602);
  g.dynamicWrite=true;sent=[];r=await governedMcp(call("new_write"),g,kv,origin,fetcher);assert.equal((await r.json()).result.content[0].text,"ok");
  entries=[tool("new_read",{readOnlyHint:false})];g.allowWrite=false;g.dynamicWrite=false;sent=[];r=await governedMcp(call("new_read"),g,kv,origin,fetcher);assert.equal((await r.json()).error.code,-32602);assert.deepEqual(sent,["tools/list:"]);
  entries=[];g.allowWrite=true;g.dynamicWrite=true;sent=[];r=await governedMcp(call("missing"),g,kv,origin,fetcher);assert.equal((await r.json()).error.code,-32602);assert.deepEqual(sent,["tools/list:"]);
});
test("pagination uses the same grant and session",async()=>{
  const g=await newGrant(pat,randomCode()),other=await newGrant(pat,randomCode());
  g.allowWrite=true;g.dynamicWrite=true;
  const foreign=await sealSession("other",other.sessionKey);
  assert.equal((await governedMcp(call("new",foreign),g,kv,origin,()=>assert.fail("cross-grant fetch"))).status,404);
  const session=await sealSession("session-A",g.sessionKey);let n=0;
  const fetcher=async(url,init)=>{
    assert.equal(init.headers.get("mcp-session-id"),"session-A");
    const m=JSON.parse(new TextDecoder().decode(init.body));n++;
    if(n===1)return Response.json({jsonrpc:"2.0",id:m.id,result:{tools:[],nextCursor:"page2"}});
    if(n===2){assert.equal(m.params.cursor,"page2");return Response.json({jsonrpc:"2.0",id:m.id,result:{tools:[tool("new")]}});}
    assert.equal(m.method,"tools/call");return Response.json({jsonrpc:"2.0",id:m.id,result:{content:[]}});
  };
  assert.ok((await (await governedMcp(call("new",session),g,kv,origin,fetcher)).json()).result);assert.equal(n,3);
  const error=await governedMcp(call("new"),g,kv,origin,()=>new Response("",{status:503}));assert.equal((await error.json()).error.code,-32603);
});
