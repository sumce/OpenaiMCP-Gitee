// Official Gitee MCP is a fixed, trusted transport endpoint; hints are advisory.
// The historical sets classify old unannotated tools and preserve existing grant scope.
// They are NOT the discovery catalog or the allowlist for fresh dynamic-write grants.
const legacyRead=new Set("list_user_repos get_file_content list_releases search_open_source_repositories search_files_by_content compare_branches_tags list_repo_pulls get_pull_detail get_diff_files list_comments get_repo_issue_detail list_repo_issues get_user_info search_users list_user_notifications".split(" "));
const legacyWrite=new Set("create_repo fork_repository create_release merge_pull create_pull update_pull manage_pull_review create_comment create_issue update_issue".split(" "));
const additive=new Set("create_repo fork_repository create_release create_pull create_comment create_issue".split(" "));
export const object=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
export const validName=x=>typeof x==="string"&&x.length>0&&x.length<=128&&/^[A-Za-z0-9_.-]+$/.test(x);
export const validTool=t=>object(t)&&validName(t.name)&&object(t.inputSchema)&&t.inputSchema.type==="object"&&(t.description===undefined||typeof t.description==="string")&&(t.outputSchema===undefined||object(t.outputSchema)&&t.outputSchema.type==="object");
export function classify(t){
  const a=object(t.annotations)?t.annotations:{};
  // Observed Gitee MCP on 2026-12-13: all 25 tools carry the same mcp-go
  // default annotations, including known reads. Only the exact default
  // tuple or missing hints receives the historical reviewed-read fallback.
  const defaults=a.readOnlyHint===false&&a.destructiveHint===true&&a.idempotentHint===false&&a.openWorldHint===true;
  const absent=a.readOnlyHint===undefined&&a.destructiveHint===undefined;
  const read=!legacyWrite.has(t.name)&&((a.readOnlyHint===true&&a.destructiveHint!==true)||(legacyRead.has(t.name)&&(defaults||absent)));
  return {readOnlyHint:read,destructiveHint:!read&&(!additive.has(t.name)||a.destructiveHint===true),openWorldHint:true,idempotentHint:read};
}
export function upstreamAllowed(t,grant){
  return validTool(t)&&(classify(t).readOnlyHint||grant?.allowWrite===true&&(grant.dynamicWrite===true||legacyWrite.has(t.name)));
}
export function mapUpstream(t,auth){
  const a=classify(t);
  // Forward schemas verbatim; do not forward arbitrary _meta/UI URLs or third-party security schemes.
  return {name:t.name,description:t.description??"",inputSchema:t.inputSchema,...(typeof t.title==="string"?{title:t.title}:{}),...(t.outputSchema?{outputSchema:t.outputSchema}:{}),annotations:a,securitySchemes:auth,_meta:{securitySchemes:auth}};
}
export const MAX_PAGES=16,MAX_TOOLS=1024,MAX_CATALOG_BYTES=4*1024*1024;
export async function collectCatalog(fetchPage){
  let cursor,headers;const names=new Set(),cursors=new Set(),tools=[];let bytes=0;
  for(let page=0;page<MAX_PAGES;page++){
    const result=await fetchPage(cursor,page);headers=result.headers;
    if(!object(result.result)||!Array.isArray(result.result.tools))throw Error("Invalid upstream catalog");
    for(const t of result.result.tools){
      if(!validTool(t)||names.has(t.name))throw Error("Invalid or duplicate upstream tool");
      names.add(t.name);tools.push(t);bytes+=new TextEncoder().encode(JSON.stringify(t)).length;
      if(tools.length>MAX_TOOLS||bytes>MAX_CATALOG_BYTES)throw Error("Catalog exceeds gateway limit");
    }
    const next=result.result.nextCursor;
    if(next===undefined||next===null||next==="")return {tools,headers};
    if(typeof next!=="string"||next.length>4096||cursors.has(next))throw Error("Invalid or repeated catalog cursor");
    cursors.add(next);cursor=next;
  }
  throw Error("Catalog pagination exceeds gateway limit");
}
