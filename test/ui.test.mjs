import {test} from "node:test";
import assert from "node:assert/strict";
import {preferences,formPreferences,home,privacy,terms,revokePage,consentPage,errorPage} from "../src/ui.mjs";
const origin="https://gateway.example";
const p=(path="/",headers={})=>preferences(new Request(origin+path,{headers}));
test("language and theme are allowlisted, browser language works",()=>{
 assert.equal(p("/",{"accept-language":"zh-CN,en;q=0.8"}).lang,"zh");
 assert.equal(p("/?lang=en&theme=dark",{"accept-language":"zh"}).lang,"en");
 assert.equal(p("/?theme=evil").theme,"system");
 const f=formPreferences(p(),new URLSearchParams({lang:"zh",theme:"dark"}));assert.equal(f.lang,"zh");assert.equal(f.theme,"dark");
});
test("all web surfaces share document structure and secure headers",async()=>{
 for(const lang of ["zh","en"])for(const theme of ["light","dark","system"]){
  const pref=p("/?lang="+lang+"&theme="+theme);
  for(const response of [home(pref,origin),privacy(pref),terms(pref),revokePage(pref),revokePage(pref,true),errorPage(pref,400,"AUTH_START"),errorPage(pref,404,"NOT_FOUND")]){
   assert.equal(response.headers.get("cache-control"),"no-store");assert.equal(response.headers.get("referrer-policy"),"strict-origin");
   assert.match(response.headers.get("content-security-policy"),/default-src 'none'/);
   const html=await response.text();assert.match(html,new RegExp('lang="'+(lang==="zh"?"zh-CN":"en")+'" data-theme="'+theme+'"'));assert.match(html,/<main id="main"/);assert.equal((html.match(/<h1>/g)||[]).length,1);assert.doesNotMatch(html,/<script|<iframe/i);
  }
 }
});
test("consent preserves OAuth cookie and controls; escapes metadata and navigation",async()=>{
 const pref=p("/authorize?client_id=abc&state=%22%3Cscript%3E&lang=zh");
 const r=consentPage(pref,{clientName:'<img src=x onerror=alert(1)>',redirectUri:"https://chatgpt.com/connector_platform_oauth_redirect",handle:'opaque&"',recovery:"a".repeat(64),headers:{"set-cookie":"consent=abc; Secure; HttpOnly"}});
 assert.equal(r.headers.get("set-cookie"),"consent=abc; Secure; HttpOnly");assert.match(r.headers.get("content-security-policy"),/form-action 'self' https:\/\/chatgpt\.com/);
 const html=await r.text();assert.doesNotMatch(html,/<img|<script/i);assert.match(html,/name="handle" value="opaque&#38;&#34;"/);assert.match(html,/name="recovery" value="a{64}"/);
 for(const name of ["pat","write","dynamic_write","accept","decision"])assert.match(html,new RegExp('name="'+name+'"'));
 assert.doesNotMatch(html,/type="checkbox"[^>]*\bchecked\b/);assert.match(html,/state=%22%3Cscript%3E/);
});
