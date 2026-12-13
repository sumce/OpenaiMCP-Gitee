import {reply} from "./core.mjs";
export async function rateGuard(binding,key){
  try {
    if(!binding || typeof binding.limit!=="function")return reply(503,"Rate limiter unavailable");
    const {success}=await binding.limit({key});
    return success?null:reply(429,"Too many requests",{"retry-after":"60"});
  }catch{return reply(503,"Rate limiter unavailable");}
}
