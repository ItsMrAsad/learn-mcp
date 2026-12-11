import { bindings, defineConfig, exports, triggers } from "cf/config";

export const d1DatabaseId = "9fa18f0c-279b-4b6f-9669-6c1546f77ea5";
export const betterAuthUrl = "https://learn-mcp-step-13.asadurrehmanhq.workers.dev";

// The import queue and its dead-letter queue. The step number in the names
// keeps later steps from consuming this step's messages.
const IMPORT_QUEUE = "learn-mcp-step-13-order-imports";
const IMPORT_DLQ = "learn-mcp-step-13-order-imports-dlq";
const WORKER_NAME = "learn-mcp-step-13";
const REPORT_WORKFLOW = "learn-mcp-step-13-sales-report";

export default defineConfig({
  worker: {
    name: WORKER_NAME,
    compatibilityDate: "2026-12-11",
    entrypoint: "src/index.ts",
    workersDev: true,
    // UserState: one Durable Object per signed-in user (drafts and the rate limit).
    exports: {
      UserState: exports.durableObject({ storage: "sqlite" }),
      GenerateSalesReport: exports.workflow({ name: REPORT_WORKFLOW }),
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
      DB: bindings.d1({ name: "learn-mcp-step-13-auth", id: d1DatabaseId }),
      HYPERDRIVE: bindings.hyperdrive({ id: "a4b217a7b8564dcb9d870d7971218cc6" }),
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: "41b60ada46544be081cfffaa9f373e4b" }),
      SETTINGS_CACHE: bindings.kv({ id: "90ce8e309c394dad993919a1f1f05c6c" }),
      AI: bindings.ai({}),
      // The producer: the tool sends import batches to this queue.
      ORDER_IMPORTS: bindings.queue({ name: IMPORT_QUEUE }),
      SALES_REPORTS: bindings.workflow({
        name: REPORT_WORKFLOW,
        worker: WORKER_NAME,
        exportName: "GenerateSalesReport",
      }),
    },
  },
});
