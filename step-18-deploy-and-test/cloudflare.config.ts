import { bindings, defineConfig, exports, triggers } from "cf/config";

// Two environments that share nothing: each has its own Worker, D1 sign-in
// database, KV namespace, queues, Workflow and Neon branches. A staging test
// can then never touch production data (step 18, question 11).
//
//   production  npm run deploy           (cf deploy, no --mode)
//   staging     npm run deploy:staging  (cf deploy --mode staging)
//
// The Hyperdrive IDs come from `cf hyperdrive create`, which you run yourself,
// because its request holds a database password (see the step README).
const PRODUCTION = {
  workerName: "learn-mcp-step-18",
  betterAuthUrl: "https://learn-mcp-step-18.100xfoundershq.workers.dev",
  d1Id: "bb96cdfc-2174-4eff-b3e3-27fc4ff3b9c5",
  kvId: "92a78830e816448394232501a1a977f8",
  hyperdrive: "95ac902e751647529f2787ddc9e1f86b",
  hyperdriveEnterprise: "2532bf0866c24fc195e3008bc5dcbc99",
};

const STAGING = {
  workerName: "learn-mcp-step-18-staging",
  betterAuthUrl: "https://learn-mcp-step-18-staging.100xfoundershq.workers.dev",
  d1Id: "4fbbf8a4-2bd7-4640-bcd5-7aa78240a5a3",
  kvId: "78334cc87a714aa28f3c75a03f13c40a",
  hyperdrive: "d9c035d0905a4167959824add0f85c93",
  hyperdriveEnterprise: "3d7b9842c74c4a6d90ede9f4a496f24f",
};

// The migration and seed scripts work on production.
export const d1DatabaseId = PRODUCTION.d1Id;
export const betterAuthUrl = PRODUCTION.betterAuthUrl;

export default defineConfig(({ mode }) => {
  // Only "staging" picks the staging set. Every other mode (production, test, dev) uses production.
  const env = mode === "staging" ? STAGING : PRODUCTION;
  const WORKER_NAME = env.workerName;
  // The queue names carry the environment, so each queue has one consumer.
  const IMPORT_QUEUE = `${WORKER_NAME}-order-imports`;
  const IMPORT_DLQ = `${WORKER_NAME}-order-imports-dlq`;
  const EVENTS_QUEUE = `${WORKER_NAME}-events`;
  const EVENTS_DLQ = `${WORKER_NAME}-events-dlq`;
  const REPORT_WORKFLOW = `${WORKER_NAME}-sales-report`;

  return {
    worker: {
      name: WORKER_NAME,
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
        BETTER_AUTH_URL: bindings.text(env.betterAuthUrl),
        BETTER_AUTH_SECRET: bindings.secret(),
        // Signs the confirmations for destructive tools (src/confirm.ts).
        CONFIRM_KEY: bindings.secret(),
        DB: bindings.d1({ name: `${WORKER_NAME}-auth`, id: env.d1Id }),
        HYPERDRIVE: bindings.hyperdrive({ id: env.hyperdrive }),
        HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({ id: env.hyperdriveEnterprise }),
        SETTINGS_CACHE: bindings.kv({ id: env.kvId }),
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
