import { bindings, defineConfig } from "cf/config";

export const d1DatabaseId = "ef73111c-699d-41eb-a3e7-309541bad38a";
export const betterAuthUrl = "https://learn-mcp-step-08.iammrqureshi.workers.dev";

export default defineConfig({
  worker: {
    name: "learn-mcp-step-08",
    compatibilityDate: "2026-12-10",
    entrypoint: "src/index.ts",
    workersDev: true,
    previewUrls: false,
    observability: { enabled: true },
    env: {
      BETTER_AUTH_URL: bindings.text(betterAuthUrl),
      BETTER_AUTH_SECRET: bindings.secret(),
      DB: bindings.d1({ name: "learn-mcp-step-08-auth", id: d1DatabaseId }),
      HYPERDRIVE: bindings.hyperdrive({ id: "918a9f412c8040889ea3860160874439" }),
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: "7061bb75db954faaad16803d6aada599" }),
      SETTINGS_CACHE: bindings.kv({ id: "d91258f246724a6b99941fb2a43e4e67" }),
      AI: bindings.ai({}),
    },
  },
});
