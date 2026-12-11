import { bindings, defineConfig, exports, triggers } from "cf/config";

export const d1DatabaseId = "c88e8aa3-1897-45ab-a323-8494974f2729";
export const betterAuthUrl = "https://learn-mcp-step-16.100xfoundershq.workers.dev";

// The import queue and its dead-letter queue. The step number in the names
// keeps later steps from consuming this step's messages.
const IMPORT_QUEUE = "learn-mcp-step-16-order-imports";
const IMPORT_DLQ = "learn-mcp-step-16-order-imports-dlq";
const WORKER_NAME = "learn-mcp-step-16";
const REPORT_WORKFLOW = "learn-mcp-step-16-sales-report";
// The events queue carries pointers to outbox rows (src/events.ts). Its own dead-letter queue.
const EVENTS_QUEUE = "learn-mcp-step-16-events";
const EVENTS_DLQ = "learn-mcp-step-16-events-dlq";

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
      triggers.queue({
        name: EVENTS_QUEUE,
        deadLetterQueue: EVENTS_DLQ,
        maxBatchSize: 10,
        maxBatchTimeout: 2,
        maxRetries: 5,
        retryDelay: 30,
      }),
      triggers.queue({ name: EVENTS_DLQ, maxBatchSize: 10, maxBatchTimeout: 2 }),
    ],
    previewUrls: false,
    observability: { enabled: true },
    env: {
      BETTER_AUTH_URL: bindings.text(betterAuthUrl),
      BETTER_AUTH_SECRET: bindings.secret(),
      // Signs the confirmations for destructive tools (src/confirm.ts).
      CONFIRM_KEY: bindings.secret(),
      DB: bindings.d1({ name: "learn-mcp-step-16-auth", id: d1DatabaseId }),
      HYPERDRIVE: bindings.hyperdrive({ id: "9610b8bbd5a84b5d8468c4896ac2e02d" }),
      HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: "cc421704850f4c80be75300f9c54ca8c" }),
      SETTINGS_CACHE: bindings.kv({ id: "e31fe232590c42d5af4c7398be79a83e" }),
      AI: bindings.ai({}),
      // The producer: the tool sends import batches to this queue.
      ORDER_IMPORTS: bindings.queue({ name: IMPORT_QUEUE }),
      // The producer for business events: create_order queues one message per new event.
      EVENTS: bindings.queue({ name: EVENTS_QUEUE }),
      SALES_REPORTS: bindings.workflow({
        name: REPORT_WORKFLOW,
        worker: WORKER_NAME,
        exportName: "GenerateSalesReport",
      }),
    },
  },
});
