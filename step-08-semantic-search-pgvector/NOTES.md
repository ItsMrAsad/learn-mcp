Live MCP URL: https://learn-mcp-step-08.iammrqureshi.workers.dev/mcp

# Step 08 · Tenant-scoped policy and catalog search

## Local build

Stockroom returns up to three policy passages with document and line citations. Below the similarity threshold of 0.55, it returns an abstention. The catalog tool searches product descriptions. A policy replacement requires a current admin, confirmation of the exact document, and an unchanged document revision.

The two tools search through the company from the verified sign-in, and pgvector runs inside the same transaction as row-level security. The shared Neon branch can inherit the Step 07 enterprise route. Step 08 uses a new enterprise route and independent Hyperdrive bindings so the two Workers can coexist.

Local verification with Cloudflare CLI 1.0 passed typechecking, all 74 tests, the Worker build, the deployment dry run, and both D1 migrations in the local simulator. The fixed retrieval set passed with 10 of 10 cited hits in the top three and 2 of 2 correct abstentions using deterministic embeddings in the Workers runtime. The real bge-m3 evaluation at 0.55 also returned 10 of 10 cited hits and 2 of 2 correct abstentions using the same restricted database role as the Worker.

At 1,024 float32 dimensions, 1,000 vectors use about 4.1 MB for the vectors alone. At 50 input tokens per passage and the [bge-m3 listed unit price](https://developers.cloudflare.com/workers-ai/models/bge-m3/), 1,000 such passages cost about $0.00059 before any free allowance. Table and HNSW index storage are additional. The real eval prints a query plan and compares catalog-name searches by meaning and by words.

## Live setup

The Step 08 Worker is deployed. An anonymous MCP request returned the expected 401 with an OAuth discovery challenge. The protected-resource metadata, authorization metadata, and sign-in page each returned HTTP 200. Both Neon branches have pgvector and forced row-level security, and each is connected through its own Hyperdrive binding with query caching disabled. Anas’s Shared company and Asad’s Enterprise company each have 129 orders, five embedded policy passages, and 12 embedded catalog descriptions.

1. Create a Step 08 shared Neon branch from Step 07 and an independent Step 08 enterprise Neon endpoint. Add the owner connection strings to the ignored `.env.owner`, then run `npm run db:migrate:all`.
2. Ask your coding agent to create `learn-mcp-step-08-auth` in D1 and a fresh KV namespace for settings. Add their IDs to `cloudflare.config.ts`. Ask the agent to apply the auth migrations locally with `npm run db:migrate:local` and approve the remote application with `npm run db:migrate:remote`.
3. Privately set a login password for the existing `stockroom_app` role on each Step 08 Neon database. The agent can prepare each password-free request using `npm run db:app-role -- prod` or `npm run db:app-role -- enterprise`. Add the matching password yourself and run `node ./node_modules/cf/bin/cf hyperdrive create --body (Get-Content hyperdrive.json -Raw)` from this folder in PowerShell. Calling the installed CLI through Node preserves the JSON argument on Windows. Give the agent the resulting IDs for `HYPERDRIVE` and `HYPERDRIVE_ENTERPRISE` in `cloudflare.config.ts`. Delete your local request after each creation before generating the next one. [Hyperdrive setup](../docs/cloudflare-cli-with-your-agent.md#hyperdrive-the-command-you-run)
4. Set `betterAuthUrl` in `cloudflare.config.ts` to the Step 08 Worker address. Run `npx cf workers secrets update BETTER_AUTH_SECRET` from this folder and enter your fresh secret privately. Ask your agent to deploy after you approve. Add the verified live `/mcp` URL as the first line of these notes.
5. Sign in to Step 08 with two demo accounts to create their companies. Run `npm run db:seed -- <shared-email> shared` and `npm run db:seed -- <enterprise-email> enterprise`. Each command prints the resulting company ID.
6. Use the authenticated Cloudflare CLI for Workers AI, or put `WORKERS_AI_ACCOUNT_ID` and `WORKERS_AI_API_TOKEN` in an ignored `.env.embeddings` file. Run `npm run embed -- shared <shared-company-id>` and `npm run embed -- enterprise <enterprise-company-id>`. Store the two restricted connector passwords as `SHARED_PASSWORD` and `ENTERPRISE_PASSWORD` in the ignored `.env.hyperdrive-passwords` file for the real evaluation. Run `npm run eval:retrieval -- --real <shared-company-id> <enterprise-company-id>` to reproduce the scores and query plan.

## Signed-in checks and defence

| Client and company | Discount question | Question outside the sales policy |
| --- | --- | --- |
| Claude · Anas’s Shared company | A 12% discount requires manager approval. Claude cited **Sales policy, line 1**, which sets the limit at **5%**. | Claude searched Stockroom and said the sales policy does not cover parental leave. |
| ChatGPT · Asad’s Enterprise company | A 12% discount is allowed without manager approval. ChatGPT cited **Sales policy, line 1**, which sets the limit at **15%**. | For the office Wi-Fi question, ChatGPT reported `abstained: true` and zero matching passages. |

The same discount question retrieved each signed-in company’s rule. A separate backend check using the restricted database role and bge-m3 ranked **Vaccine Cooler 25L** first for the temperature-sensitive vaccine transport query in both companies.

On the demo data, `EXPLAIN` showed Postgres scanning the company’s entries by the primary-key index and sorting by cosine distance. Both semantic and keyword search ranked the requested product first for the three catalog names tested.

Save the four client screenshots in this folder as `claude.png`, `chatgpt.png`, `claude-abstain.png`, and `chatgpt-abstain.png`. The [submission checklist](README.md#submission-checklist) lists the evidence for the final tag.

Project defence video pending.

## My reflection

- **What I learned** I asked the same 12% discount question in Claude and ChatGPT and saw two different limits. The signed-in company determines which policy the tool can search. The line number let me check where each answer came from.
- **What was hard and how I got past it** I was unsure whether to create separate accounts in Claude and ChatGPT. I set up two Stockroom accounts, connected them, and checked a cited answer and an out-of-scope question in both apps.
- **What I’ll learn next** I want to build the Step 09 orders table and check how it can show each company its own orders inside Claude and ChatGPT.
