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
