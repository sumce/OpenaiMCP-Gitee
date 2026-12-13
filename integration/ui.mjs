import assert from "node:assert/strict";
import {createServer} from "node:http";
import {mkdir,readFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {chromium} from "playwright";
import {preferences,home,privacy,terms,revokePage,consentPage,errorPage} from "../src/ui.mjs";
const require=createRequire(import.meta.url),axe=await readFile(require.resolve("axe-core/axe.min.js"),"utf8");
const recovery="a".repeat(64),handle="test-consent";
let submitted;
const server=createServer(async(req,res)=>{
 const u=new URL(req.url,"http://localhost"),p=preferences(new Request(u,{headers:req.headers}));
 if(req.method==="POST"){
   let raw="";for await(const chunk of req)raw+=chunk;submitted=new URLSearchParams(raw);
   res.writeHead(200,{"content-type":"text/plain"});res.end("test submission");return;
 }
 const r=u.pathname==="/"?home(p,"https://gateway.example"):u.pathname==="/privacy"?privacy(p):u.pathname==="/terms"?terms(p):u.pathname==="/revoke"?revokePage(p):u.pathname==="/done"?revokePage(p,true):u.pathname==="/authorize"?consentPage(p,{clientName:"ChatGPT test",redirectUri:"https://chatgpt.com/connector_platform_oauth_redirect",handle,recovery}):errorPage(p,400,"AUTH_START");
 // Serve the exact rendered HTML; axe is injected by browser devtools, not production.
 res.writeHead(r.status,Object.fromEntries(r.headers));res.end(await r.text());
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const base="http://127.0.0.1:"+server.address().port;
await mkdir("ui-artifacts",{recursive:true});
const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
try{
 let cases=0;
 for(const lang of ["zh","en"])for(const theme of ["light","dark"])for(const width of [320,1280]){
  const context=await browser.newContext({viewport:{width,height:900},colorScheme:theme,bypassCSP:true});
  const page=await context.newPage();
  for(const path of ["/","/authorize","/privacy","/terms","/revoke","/done","/error"]){
   await page.goto(base+path+"?lang="+lang+"&theme="+theme);
   assert.equal(await page.locator("html").getAttribute("lang"),lang==="zh"?"zh-CN":"en");
   assert.equal(await page.locator("h1").count(),1);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"Horizontal overflow "+path+" "+width);
   await page.addScriptTag({content:axe});
   const audit=await page.evaluate(()=>axe.run(document,{runOnly:{type:"tag",values:["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"]}}));
   assert.deepEqual(audit.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)})),[],path+" "+lang+" "+theme+" "+width);
   if((path==="/"||path==="/authorize")&&lang==="zh")await page.screenshot({path:"ui-artifacts/"+(path==="/"?"home":"authorize")+"-"+theme+"-"+width+".png",fullPage:true});
   cases++;
  }
  await context.close();
 }
 const page=await browser.newPage({viewport:{width:375,height:812},colorScheme:"dark"});
 await page.goto(base+"/authorize?lang=en&theme=system&state=test-state");
 assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).colorScheme),"dark");
 await page.getByRole("link",{name:"中文",exact:true}).click();
 assert.equal(new URL(page.url()).searchParams.get("state"),"test-state");
 assert.equal(await page.locator("html").getAttribute("lang"),"zh-CN");
 await page.getByRole("link",{name:"浅色",exact:true}).click();
 assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).colorScheme),"light");
 assert.equal(await page.locator('input[name=write]').isChecked(),false);
 assert.equal(await page.locator('input[name=dynamic_write]').isChecked(),false);
 await page.locator('input[name=pat]').fill("dummy_token_not_real");
 await page.locator('input[name=write]').check();
 await page.locator('input[name=dynamic_write]').check();
 await page.locator('input[name=accept]').check();
 await page.locator('button[value=approve]').click();
 assert.equal(submitted.get("handle"),handle);assert.equal(submitted.get("recovery"),recovery);assert.equal(submitted.get("pat"),"dummy_token_not_real");
 assert.equal(submitted.get("dynamic_write"),"yes");assert.equal(submitted.get("lang"),"zh");assert.equal(submitted.get("theme"),"light");
 await page.goto(base+"/authorize?lang=en");
 await page.locator('button[value=deny]').click();assert.equal(submitted.get("decision"),"deny");
 console.log("PASS: "+cases+" page/language/theme/viewport combinations; automated axe AA checks, theme switch, language switch, form submission and cancel");
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
