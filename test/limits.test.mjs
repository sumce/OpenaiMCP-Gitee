import {test} from "node:test";
import assert from "node:assert/strict";
import {rateGuard} from "../src/limits.mjs";
test("rate limit is fail-closed and passes per-connection key",async()=>{
  assert.equal(await rateGuard({limit:async({key})=>{assert.equal(key,"connection-a");return {success:true};}},"connection-a"),null);
  const limited=await rateGuard({limit:async()=>({success:false})},"connection-a");
  assert.equal(limited.status,429);assert.equal(limited.headers.get("retry-after"),"60");
  assert.equal((await rateGuard(undefined,"connection-a")).status,503);
  assert.equal((await rateGuard({limit:async()=>{throw Error("unavailable");}},"connection-a")).status,503);
});
