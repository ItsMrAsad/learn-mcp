import { bindings, defineConfig, exports, triggers } from "cf/config";

// Step 12's own resources, created on the second Cloudflare account. The
// Hyperdrive IDs below are still step 11's: replace them with the step-12
// Hyperdrive configs before you deploy.
export const d1DatabaseId = "6dd62f93-44e8-4f55-a61a-67abbd5c3d1c";
export const betterAuthUrl = "https://learn-mcp-step-12.asadurrehmanhq.workers.dev";

// The import queue and its dead-letter queue. The step number in the names
// keeps later steps from consuming this step's messages.
const IMPORT_QUEUE = "learn-mcp-step-12-order-imports";
const IMPORT_DLQ = "learn-mcp-step-12-order-imports-dlq";

export default defineConfig({
  worker: {
    name: "learn-mcp-step-12",
    compatibilityDate: "2026-12-10",
    entrypoint: "src/index.ts",
    workersDev: true,
    // UserState: one Durable Object per signed-in user (drafts and the rate limit).
    exports: {
      UserState: exports.durableObject({ storage: "sqlite" }),
    },
    // The same Worker produces and consumes imports. A batch of up to 10
    // messages is delivered together; a message that fails 5 times goes to the
    // dead-letter queue, which has its own consumer so its rows get marked failed.
    triggers: [
      triggers.queue({
        name: IMPORT_QUEUE,
        deadLetterQueue: IMPORT_DLQ,
        maxBatchSize: 10,
        maxBatchTimeout: 2,
        maxRetries: 5,
        retryDelay: 30,
      }),
      triggers.queue({ name: IMPORT_DLQ, maxBatchSize: 10, maxBatchTimeout: 2 }),
    ],
    previewUrls: false,
    observability: { enabled: true },
    env: {
      BETTER_AUTH_URL: bindings.text(betterAuthUrl),
      BETTER_AUTH_SECRET: bindings.secret(),
      DB: bindings.d1({ name: "learn-mcp-step-12-auth", id: d1DatabaseId }),
      HYPERDRIVE: bindings.hyperdrive({ id: "37e90fa63730438393389733e06a416e" }),
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: "19e5d324d6ea4c56a959f9b32042ead7" }),
      SETTINGS_CACHE: bindings.kv({ id: "ca4e8f3cc1bb484a98d8c46c76f58d8c" }),
      AI: bindings.ai({}),
      // The producer: the tool sends import batches to this queue.
      ORDER_IMPORTS: bindings.queue({ name: IMPORT_QUEUE }),
    },
  },
});
