import { bindings, defineConfig, exports } from "cf/config";

// Step 11's own D1 auth database (learn-mcp-step-11-auth).
export const d1DatabaseId = "d8e3f377-8a1e-454e-878e-2829a0d0e94b";
export const betterAuthUrl = "https://learn-mcp-step-11.asadurrehmanhq.workers.dev";

export default defineConfig({
  worker: {
    name: "learn-mcp-step-11",
    compatibilityDate: "2026-12-10",
    entrypoint: "src/index.ts",
    workersDev: true,
    // UserState: one Durable Object per signed-in user (drafts and the rate limit).
    exports: {
      UserState: exports.durableObject({ storage: "sqlite" }),
    },
    previewUrls: false,
    observability: { enabled: true },
    env: {
      BETTER_AUTH_URL: bindings.text(betterAuthUrl),
      BETTER_AUTH_SECRET: bindings.secret(),
      DB: bindings.d1({ name: "learn-mcp-step-11-auth", id: d1DatabaseId }),
      HYPERDRIVE: bindings.hyperdrive({ id: "0c73a0bed9724028997f642efacbcebe" }),
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: "00167fa533484439aeedaf649787b0a5" }),
      SETTINGS_CACHE: bindings.kv({ id: "e5551cbb12fd4ae9b87210902cb5ae0b" }),
      AI: bindings.ai({}),
    },
  },
});
