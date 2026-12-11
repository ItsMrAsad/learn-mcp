import { bindings, defineConfig, exports, triggers } from "cf/config";

export const d1DatabaseId = "bdde3799-4b74-4d4e-9930-b64ddb3baa1c";
export const betterAuthUrl = "https://learn-mcp-step-14.asadurrehmanhq.workers.dev";

// The import queue and its dead-letter queue. The step number in the names
// keeps later steps from consuming this step's messages.
const IMPORT_QUEUE = "learn-mcp-step-14-order-imports";
const IMPORT_DLQ = "learn-mcp-step-14-order-imports-dlq";
const WORKER_NAME = "learn-mcp-step-14";
const REPORT_WORKFLOW = "learn-mcp-step-14-sales-report";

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
      DB: bindings.d1({ name: "learn-mcp-step-14-auth", id: d1DatabaseId }),
      HYPERDRIVE: bindings.hyperdrive({ id: "088f6a8188d148e58cb5104288ebe44e" }),
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: "8eed4cdfa3844b6790471397e1d43e29" }),
      SETTINGS_CACHE: bindings.kv({ id: "434eec1558114e61b0f00a614e8120ea" }),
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
