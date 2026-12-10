import { bindings, defineConfig } from "cf/config";

// Step 10's own D1 auth database (learn-mcp-step-10-auth).
export const d1DatabaseId = "468798b4-05a4-46b0-b2f0-8aef0574fc4d";
export const betterAuthUrl = "https://learn-mcp-step-10.iammrqureshi.workers.dev";

export default defineConfig({
  worker: {
    name: "learn-mcp-step-10",
    compatibilityDate: "2026-12-10",
    entrypoint: "src/index.ts",
    workersDev: true,
    previewUrls: false,
    observability: { enabled: true },
    env: {
      BETTER_AUTH_URL: bindings.text(betterAuthUrl),
      BETTER_AUTH_SECRET: bindings.secret(),
      DB: bindings.d1({ name: "learn-mcp-step-10-auth", id: d1DatabaseId }),
      HYPERDRIVE: bindings.hyperdrive({ id: "e70c7e6a5266461aa064457f747cffe5" }),
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: "1171a964cc734411bea50b5e67799246" }),
      SETTINGS_CACHE: bindings.kv({ id: "1e2947021de34739a0633e9b21ea2fda" }),
      AI: bindings.ai({}),
    },
  },
});
