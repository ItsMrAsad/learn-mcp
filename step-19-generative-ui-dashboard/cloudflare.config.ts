import { bindings, defineConfig, exports, triggers } from "cf/config";

// Step 19 is its own Worker with its own resources. Its queues, Workflow and
// databases carry this Worker's name, so none of them is shared with the steps
// you are still being graded on (see "Copying a step" in AGENTS.md).
//
// Replace each REPLACE-... value with the ID of the resource you create in this
// step. The Hyperdrive IDs come from `cf hyperdrive create`, which you run in your
// own terminal, because its request holds a database password.
const WORKER_NAME = "learn-mcp-step-19";
const RESOURCES = {
  betterAuthUrl: "https://learn-mcp-step-19.100xfoundershq.workers.dev",
  d1Id: "cf334549-db52-46eb-b118-bf3c6c0ec6d3",
  kvId: "9eaebc8174db4a27860aed26b3e65e96",
  hyperdrive: "f401d9c769c744919b05404f4887e221",
  hyperdriveEnterprise: "0c2e9e0f475a4a3982d8fb478d8c4b1d",
};

// The migration and seed scripts use these two values.
export const d1DatabaseId = RESOURCES.d1Id;
export const betterAuthUrl = RESOURCES.betterAuthUrl;

export default defineConfig(() => {
  // The queue names carry the Worker's name, so each queue has one consumer.
  const IMPORT_QUEUE = `${WORKER_NAME}-order-imports`;
  const IMPORT_DLQ = `${WORKER_NAME}-order-imports-dlq`;
  const EVENTS_QUEUE = `${WORKER_NAME}-events`;
  const EVENTS_DLQ = `${WORKER_NAME}-events-dlq`;
  const REPORT_WORKFLOW = `${WORKER_NAME}-sales-report`;

  return {
    worker: {
      name: WORKER_NAME,
      // The day this step was created, in UTC.
      compatibilityDate: "2026-12-12",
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
      // Traces are kept (persist) so a tool call can be opened in the dashboard after the fact.
      observability: { enabled: true, traces: { enabled: true, persist: true } },
      env: {
        BETTER_AUTH_URL: bindings.text(RESOURCES.betterAuthUrl),
        BETTER_AUTH_SECRET: bindings.secret(),
        // Signs the confirmations for destructive tools (src/confirm.ts).
        CONFIRM_KEY: bindings.secret(),
        DB: bindings.d1({ name: `${WORKER_NAME}-auth`, id: RESOURCES.d1Id }),
        HYPERDRIVE: bindings.hyperdrive({ id: RESOURCES.hyperdrive }),
        HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: RESOURCES.hyperdriveEnterprise }),
        SETTINGS_CACHE: bindings.kv({ id: RESOURCES.kvId }),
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
  };
});
