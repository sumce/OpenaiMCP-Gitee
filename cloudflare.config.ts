import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "openai-mcp-gitee",
    entrypoint: "./src/index.mjs",
    compatibilityDate: "2026-12-09",
    workersDev: false,
    previewUrls: false,
    env: {
      OAUTH_KV: bindings.kv(),
      PUBLIC_ORIGIN: bindings.secret(),
    },
  },
});
