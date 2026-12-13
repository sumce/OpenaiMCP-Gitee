import {test} from "node:test";
import assert from "node:assert/strict";
import {executeRepoCall,validateRepoCall,repoTools} from "../src/repo-write.mjs";
import {governedMcp,governedTools} from "../src/governance.mjs";
import {newGrant,randomCode,sealSession} from "../src/grant.mjs";
const origin="https://gateway.example",base="https://gitee.com/api/v5/repos/alice/project",head="a".repeat(40),next="b".repeat(40),blob="c".repeat(40),pat="test_pat_for_account_a";
const target={owner:"alice",repo:"project",branch:"fix/bug"};
const change={...target,path:"src/你好.js",action:"update",file_content:"// 你好\n",message:"fix: bug",sha:blob};
function mock(handler,opts={}){
  const calls=[];
  const fetcher=async(url,init)=>{
    assert.equal(init.headers.authorization,"Bearer "+pat);assert.equal(init.redirect,"manual");assert.ok(!url.includes(pat));
    calls.push({url,method:init.method,body:init.body?JSON.parse(init.body):undefined});
    if(url===base&&init.method==="GET")return Response.json({default_branch:"main"});
    if(url===base+"/branches/fix%2Fbug"&&init.method==="GET")return Response.json({name:"fix/bug",commit:{sha:opts.head||head},protected:opts.protected||false});
    return handler(calls.at(-1));
  };
  return {fetcher,calls};
}
test("create_branch and list_repo_branches use Gitee's explicit branch endpoints",async()=>{
  const m=mock(({url,method,body})=>{
    if(method==="GET"){assert.match(url,/\/branches\?page=1&per_page=30$/);return Response.json([{name:"main",commit:{sha:head}}]);}
    assert.equal(url,base+"/branches");assert.equal(method,"POST");assert.deepEqual(body,{branch_name:"fix/bug",refs:"main"});return Response.json({name:"fix/bug",commit:{sha:head}},{status:201});
  });
  assert.equal((await executeRepoCall("list_repo_branches",{owner:"alice",repo:"project"},pat,m.fetcher)).branches[0].head_sha,head);
  assert.equal((await executeRepoCall("create_branch",{owner:"alice",repo:"project",branch_name:"fix/bug",refs:"main"},pat,m.fetcher)).created,true);
});
test("single file update uses PUT and exact blob SHA; UTF-8 encoded as Base64",async()=>{
  const m=mock(({url,method,body})=>{assert.match(url,/\/contents\/src\/%E4%BD%A0%E5%A5%BD\.js$/);assert.equal(method,"PUT");assert.equal(body.sha,blob);assert.equal(body.branch,"fix/bug");assert.equal(Buffer.from(body.content,"base64").toString("utf8"),change.file_content);return Response.json({commit:{sha:next}});});
  assert.equal((await executeRepoCall("commit_file",change,pat,m.fetcher)).commit_sha,next);
  const create={...change,action:"create"};delete create.sha;
  const n=mock(({method,body})=>{assert.equal(method,"POST");assert.ok(!("sha" in body));return Response.json({commit:{sha:next}},{status:201});});
  assert.equal((await executeRepoCall("commit_file",create,pat,n.fetcher)).files_changed,1);
});
test("multi-file commit uses one POST with actions; no partial fallback",async()=>{
  const args={...target,expected_head:head,message:"fix",files:[{action:"update",path:"a.js",file_content:"new",last_commit_id:head},{action:"create",path:"b.js",file_content:""}]};
  const m=mock(({url,method,body})=>{assert.equal(url,base+"/commits");assert.equal(method,"POST");assert.deepEqual(body,{branch:"fix/bug",message:"fix",actions:[{action:"update",path:"a.js",content:"new",encoding:"text",last_commit_id:head},{action:"create",path:"b.js",content:"",encoding:"text"}]});return Response.json({sha:next},{status:201});});
  assert.equal((await executeRepoCall("commit_files",args,pat,m.fetcher)).files_changed,2);assert.equal(m.calls.filter(c=>c.method==="POST").length,1);
  const stale=mock(()=>assert.fail("stale write attempted"),{head:next});
  await assert.rejects(executeRepoCall("commit_files",args,pat,stale.fetcher),/Branch head changed/);
  const failure=mock(()=>new Response("",{status:422}));await assert.rejects(executeRepoCall("commit_files",args,pat,failure.fetcher),/HTTP 422/);assert.equal(failure.calls.filter(c=>c.method==="POST").length,1);
});
test("invalid, default and protected branch writes fail before mutation",async()=>{
  for(const bad of [{...change,sha:"bad"},{...change,path:"../secret"},{...change,branch:"refs/../main"},{...change,file_content:"a".repeat(300000)}])assert.throws(()=>validateRepoCall("commit_file",bad));
  const m=mock(()=>assert.fail("write attempted"));await assert.rejects(executeRepoCall("commit_file",{...change,branch:"main"},pat,m.fetcher),/default branch/);
  const n=mock(()=>assert.fail("write attempted"),{protected:true});await assert.rejects(executeRepoCall("commit_file",change,pat,n.fetcher),/Protected branch/);
});
test("catalog and execution enforce explicit write consent and session isolation",async()=>{
  assert.deepEqual(governedTools([],{}).filter(t=>repoTools.some(r=>r.name===t.name)).map(t=>t.name),["list_repo_branches"]);
  assert.equal(governedTools([],{allowWrite:true}).filter(t=>repoTools.some(r=>r.name===t.name)).length,4);
  const grant=await newGrant(pat,randomCode()),other=await newGrant(pat,randomCode());
  const kv={get:async()=>null};const req=(session)=>new Request(origin+"/mcp",{method:"POST",headers:{"content-type":"application/json",...(session?{"mcp-session-id":session}:{})},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"create_branch",arguments:{owner:"alice",repo:"project",branch_name:"fix/bug",refs:"main"}}})});
  const denied=await governedMcp(req(),grant,kv,origin,()=>assert.fail("read-only write"));assert.equal((await denied.json()).error.code,-32602);
  grant.allowWrite=true;
  const foreign=await sealSession("other-session",other.sessionKey);
  assert.equal((await governedMcp(req(foreign),grant,kv,origin,()=>assert.fail("cross-session write"))).status,404);
  const m=mock(()=>Response.json({name:"fix/bug",commit:{sha:head}}));
  assert.equal((await (await governedMcp(req(),grant,kv,origin,m.fetcher)).json()).result.structuredContent.created,true);
});
