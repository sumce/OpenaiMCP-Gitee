import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "openai-mcp-gitee",
    entrypoint: "./src/index.mjs",
    compatibilityDate: "2026-08-06",
    compatibilityFlags: ["global_fetch_strictly_public"],
    workersDev: false,
    previewUrls: false,
    env: {
      OAUTH_KV: bindings.kv(),
      AUTH_LIMIT: bindings.rateLimit({ namespace: "912601", simple: { limit: 30, period: 60 } }),
      MCP_LIMIT: bindings.rateLimit({ namespace: "912602", simple: { limit: 120, period: 60 } }),
      PUBLIC_ORIGIN: bindings.secret(),
    },
  },
});
