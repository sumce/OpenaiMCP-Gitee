import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "openai-mcp-gitee",
    entrypoint: "./src/index.mjs",
    compatibilityDate: "2026-12-09",
    workersDev: true,
    previewUrls: false,
    env: {
      OAUTH_KV: bindings.kv({ name: "openai-mcp-gitee-oauth" }),
      GITEE_PAT: bindings.secret(),
      OWNER_SECRET: bindings.secret(),
      PUBLIC_ORIGIN: bindings.secret(),
      CHATGPT_REDIRECT_URI: bindings.secret(),
    },
  },
});
