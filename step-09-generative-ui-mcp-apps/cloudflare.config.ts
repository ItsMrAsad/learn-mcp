import { bindings, defineConfig } from "cf/config";

export const d1DatabaseId = "7b763570-c47e-4cf0-872d-0edba8405c5c";
export const betterAuthUrl = "https://learn-mcp-step-09.iammrqureshi.workers.dev";

export default defineConfig({
  worker: {
    name: "learn-mcp-step-09",
    compatibilityDate: "2026-12-10",
    entrypoint: "src/index.ts",
    workersDev: true,
    previewUrls: false,
    observability: { enabled: true },
    env: {
      BETTER_AUTH_URL: bindings.text(betterAuthUrl),
      BETTER_AUTH_SECRET: bindings.secret(),
      DB: bindings.d1({ name: "learn-mcp-step-09-auth", id: d1DatabaseId }),
      HYPERDRIVE: bindings.hyperdrive({ id: "b302c6591b8249aeba422672d9cc39c8" }),
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: "e66fceda00b84c86bcf7fcaf020e338f" }),
      SETTINGS_CACHE: bindings.kv({ id: "c69027636b4d4888a0b08a37f61c13d5" }),
      AI: bindings.ai({}),
    },
  },
});
