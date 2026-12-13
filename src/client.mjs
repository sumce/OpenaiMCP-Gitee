// DCR identifiers are opaque; only official ChatGPT HTTPS CIMD documents may be fetched.
export function allowedClientId(id){
  if(typeof id!=="string"||id.length>512||!id)return false;
  if(/^[A-Za-z0-9_-]+$/.test(id))return true;
  try{
    const u=new URL(id);
    return u.origin==="https://chatgpt.com"&&!u.username&&!u.password&&!u.search&&!u.hash&&id===u.href&&
      (u.pathname==="/oauth/client.json"||/^\/oauth\/[A-Za-z0-9_-]+\/client\.json$/.test(u.pathname));
  }catch{return false;}
}

export function allowedTokenClient(body,authorization){
  try{
    if(body.getAll("client_id").length>1||body.getAll("client_assertion").length>1)return false;
    const id=body.get("client_id");
    if(id!==null&&!allowedClientId(id))return false;
    if(authorization){
      if(!/^Basic /i.test(authorization))return false;
      const decoded=atob(authorization.slice(6));const split=decoded.indexOf(":");
      if(split<0||!allowedClientId(decodeURIComponent(decoded.slice(0,split))))return false;
    }
    if(body.has("client_assertion")){
      const parts=body.get("client_assertion").split(".");
      if(parts.length!==3||parts[1].length>16384)return false;
      const claims=JSON.parse(atob(parts[1].replace(/-/g,"+").replace(/_/g,"/")));
      // Unverified claims are used only to constrain lookup; provider verifies signature and all claims.
      if(!allowedClientId(claims.iss)||claims.sub!==claims.iss||(id!==null&&claims.iss!==id))return false;
    }
    return true;
  }catch{return false;}
}
