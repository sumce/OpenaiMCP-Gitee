import {test} from "node:test";
import assert from "node:assert/strict";
import {fileURL,readFileContent,fileTool} from "../src/file.mjs";
const args={owner:"alice",repo:"repo",path:"src/你好.txt",ref:"feature/a"};
const make=(content,extras={})=>Response.json({type:"file",encoding:"base64",content:Buffer.from(content).toString("base64"),size:Buffer.byteLength(content),...extras});
test("file path encoding and fixed origin",()=>{
  const u=fileURL(args);assert.equal(u.origin,"https://gitee.com");assert.equal(u.searchParams.get("ref"),"feature/a");assert.match(u.pathname,/%E4%BD%A0%E5%A5%BD/);
  for(const p of ["../secret","a/../b","/root","a\\b","a//b","a\0b"])assert.throws(()=>fileURL({...args,path:p}));
  assert.throws(()=>fileURL({...args,owner:".."}));assert.throws(()=>fileURL({...args,repo:"evil.com/x"}));
});
test("decode text with authenticated header and no PAT in URL",async()=>{
  const result=await readFileContent(args,"mock_token",async(url,init)=>{assert.ok(!url.includes("mock_token"));assert.equal(init.headers.authorization,"Bearer mock_token");assert.equal(init.redirect,"manual");return make("你好\n");});
  assert.equal(result.file_content,"你好\n");assert.equal(result.size,7);assert.ok(!("content" in result));assert.ok(fileTool.outputSchema.required.includes("file_content"));
});
test("empty file valid; binary, directory, wrong length and malformed Base64 fail",async()=>{
  assert.equal((await readFileContent(args,"mock",async()=>make(""))).file_content,"");
  for(const x of [()=>make("a\0b"),()=>make("a",{size:2}),()=>make("a",{type:"dir"}),()=>make("a",{content:"%%%="}),()=>make("a",{content:"/w=="}),()=>make("x".repeat(256*1024+1)),()=>new Response("",{status:302}),()=>new Response("",{status:404})])await assert.rejects(readFileContent(args,"mock",async()=>x()));
});
