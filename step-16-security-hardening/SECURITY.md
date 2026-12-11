# Security: threat model for Stockroom's sales assistant

This is the threat model for the server in this folder. It lists what needs protecting, who might attack it, every way in, and the risks ranked by how much harm they could do. Step 16 fixes each risk and adds a test that tries the attack and expects a refusal. The status column says what the code does now, and the results section says what the last full test run showed.

## What the server is

An MCP server on Cloudflare Workers. It serves Stockroom's sales tools (orders, drafts, reports, imports, events, company settings and members) to Claude and ChatGPT, for signed-in people who belong to a company (a tenant). Business data is in Neon Postgres with row-level security. Sign-in data is in D1. Per-user state is in a Durable Object, and background work runs in Queues and a Workflow.

## Assets (what we protect)

1. **Business data for each company**: orders, customers, products, prices, reports.
2. **Company control**: members, roles, company settings and the sales playbook.
3. **Sign-in tokens and secrets**: the auth secret, the Hyperdrive and database passwords, and the confirmation key `CONFIRM_KEY`.
4. **Trust in the answers**: the model should not be steered into a write or a leak by text it reads.
5. **Money and time**: rate limits and the cost of AI searches and reports.

## Who might attack it

- **A signed-in person in company A** who tries to read or change company B's data, or to act with more power than their role gives them.
- **A person who was removed or demoted** but still holds a token, or a background job that runs after their access ended.
- **An outsider who can write text into the data**, such as a customer or product name in a CSV import, a display name, or a delivery note. This text may contain instructions aimed at the model.
- **Someone holding a stolen or misdirected token**, for example a token issued for another service and sent to this server.
- **An anonymous caller on the internet** who hits the endpoints, the sign-in pages or the client-metadata fetch.
- **A curious or careless insider** who copies a secret into code, a log, a commit or a chat.

## Every way in (entry points)

| Entry point | What comes in | Who can reach it |
| --- | --- | --- |
| `/mcp` (tools, resources, prompts) | Tool arguments, bearer tokens | Any holder of a token for this server |
| `/api/auth/*` (Better Auth) | Sign-in, OAuth authorisation, the consent page | Anyone on the internet |
| Client metadata fetch (`src/cimd-fetch.ts`) | A client's metadata URL | Anyone who starts a sign-in |
| CSV import (`bulk_import_orders`, `src/import-tools.ts`) | CSV text, including names written by outsiders | Any member who can import |
| Queue consumers (`src/index.ts`, `src/imports.ts`, events) | Batches written earlier, possibly after a role change | Only the Worker, but the data came from people |
| Workflow `GenerateSalesReport` (`src/report-workflow.ts`) | A report request started earlier | Only the Worker, but started by a person |
| Durable Object `UserState` (`src/user-state.ts`) | Drafts and per-user counters | Only the user's own calls |
| Widget resources (`ui://`, `src/widget-resources.ts`) | HTML the client shows | Served to any connected client |

## Controls that already exist

- **Token audience.** Better Auth's MCP handler checks each token against this server's address (`MCP_RESOURCE` in `src/auth.ts`).
- **Membership checked on every request.** `resolveTenant` in `src/tenant.ts` looks up the person's current membership and role, so a removed person is refused on the next call (403).
- **Row-level security.** Business tables are protected in Neon, set per transaction (step 6), and `test/isolation.test.ts` checks that one company cannot see another's rows.
- **Write rate limit.** `checkWriteLimit` in `src/draft-tools.ts` limits drafts and subscriptions.
- **Input limits.** Zod schemas limit sizes and ranges, for example `limit` at most 50 and quantities at most 10,000. CSV imports are capped by `MAX_CSV_CHARS`.

## Risks, ranked by harm, and what step 16 did

| # | Risk | Harm | Status now | Fix and test |
| --- | --- | --- | --- | --- |
| R1 | Destructive tools ran with no confirmation | A mistake or a steered model removes people, replaces data or starts work | **Fixed** | `src/confirm.ts`. Six tools ask the person to type a word first: `remove_member` (the email), `approve_report`, `update_company_playbook`, `update_company_settings`, `bulk_import_orders`, `clear_draft`. The question carries a `requestState` sealed with HMAC-SHA-256 (key `CONFIRM_KEY`), bound to company, person, tool and a digest of the arguments, and expiring after 5 minutes. Tests: `test/confirm.test.ts` (9). The old `confirmed` flag on `remove_member` is gone. |
| R2 | Text typed by outsiders reads to the model as instructions | The model is steered into a write or a leak | **Mitigated** | `src/untrusted.ts`. Customer and product names, member names, group names, sales rows and policy text are fenced in `<untrusted_data>` with `<` and `>` escaped and clipped to 300 characters, and each output carries a note that the text is data only. Writes still need R1's typed word, so injected text cannot write on its own. Tests: `test/injection.test.ts` (3), including a customer named with an instruction, where reading changes nothing. |
| R3 | No per-tool scopes | A token for reading could delete members | **Fixed** | `src/scopes.ts` maps every tool to `stockroom:read`, `stockroom:write` or `stockroom:admin`. The wrapper in `src/server.ts` refuses a call without its scope (a tool error that names the scope). Scopes are requested in `src/auth.ts`. A connection made before this step has no scopes and must reconnect. Tests: `test/scopes.test.ts` (5). |
| R4 | Background work acts for a person whose access ended | A removed or demoted person's job still writes | **Checked, no change needed** | Import batches read the membership at run time and refuse a removed member (`src/imports.ts`). The report Workflow re-reads the role at each step. Live calls re-read it per request, in `resolveTenant`. Tests: `test/imports.test.ts` "stops the whole import when the person who started it is no longer a member", `test/tenancy/companies.test.ts` "refuses admin tools after demotion and stops a removed member". |
| R5 | No audit log | Nobody can tell what happened after an incident | **Fixed** | `db/migrations/0015_audit_log.sql` adds an append-only `audit_log` table (insert and read only, with row-level security). `src/audit.ts` writes one row per change: who (an ID), which tool, the outcome (`ok`, `error` or `refused`) and the request ID. It never records arguments or text. Confirmation questions are not audited, only the change. Tests: `test/audit.test.ts` (3). **Needs the learner's go to apply to the Neon branch before deploy.** |
| R6 | Rate limits covered drafts only | Cost and abuse | **Fixed** | Every `/mcp` call now counts against 240 calls per person per minute (`src/user-state.ts`, `takeCallSlot`), checked in `src/index.ts` before the MCP server runs. Refusals return 429 with a `retry-after`. Tests: `test/ratelimit.test.ts` (2) test the counter, not the HTTP path. |
| R7 | Widget HTML and text not escaped | Script or misleading content on the screen | **Checked, no change needed** | The widgets in `widgets/*.tsx` render data as React text nodes, which escape it. A search found no `dangerouslySetInnerHTML`, `innerHTML` or data-driven `href` or `src`. No automated test; the check is this search, which should be repeated after any widget change. |
| R8 | Secrets: no rotation plan | A leaked secret stays valid | **Fixed** | `npm run check:secrets` (`scripts/check-secrets.mjs`) scans the step's files for database URLs with passwords, private keys and long secret values, and prints file and line only. Expected placeholders and the local test database (127.0.0.1, no data) are skipped. Rotation plan below. |
| R9 | Client metadata fetch allow rules too loose | Information leak or a slow request | **Fixed** | `checkClientMetadataUrl` in `src/cimd-fetch.ts` refuses: non-https, user name or password in the URL, a non-default port, IP addresses, `localhost`, `.local`, `.internal`, and URLs over 2,048 characters. A declared body over 32 KB is refused, and redirects are still refused. Tests: `test/cimd.test.ts` (10). |
| R10 | Guessed IDs or injected company names reach another company | Cross-company leak | **Tested** | `test/isolation.test.ts` and `test/tenancy/companies.test.ts`. The company comes from the verified token, never from input. |

## Secrets and how to rotate each one

| Secret | Where it lives | How to rotate it |
| --- | --- | --- |
| `BETTER_AUTH_SECRET` | `.dev.vars` locally, a Worker secret when deployed | Run `cf workers secrets update BETTER_AUTH_SECRET` in your own terminal with a new random value. All sign-ins end, so people sign in again. |
| `CONFIRM_KEY` | `.dev.vars` locally, a Worker secret when deployed | Run `cf workers secrets update CONFIRM_KEY` with a new 48-byte random value. Any confirmation sealed under the old key expires at once (it lasts 5 minutes anyway). |
| Hyperdrive and Neon passwords (`stockroom_app`, the owner) | Cloudflare Hyperdrive configs, and a git-ignored owner file | Reset the role's password in Neon, then recreate the Hyperdrive config with `cf hyperdrive create` in your own terminal, delete the old config, and update `cloudflare.config.ts`. A reset breaks every Hyperdrive config that uses the old password, so do it for all steps at once. |
| D1 (sign-in data) | Bindings only, no password | No password. Delete and recreate the database only if it is compromised. |

Check before every commit: `npm run check:secrets`. Never paste a password or a full connection string into a chat. Send the host name or the ID.

## Test results

Last full run (`npm run typecheck` then `npm test`):

- Typecheck: passed.
- Tests: **21 files, 141 tests passed.** The run ends with a harmless `WorkflowTimeoutError` line that the Workflow tests always print.
- Secrets scan: no secrets found.

## Known limits (not closed in this step)

1. **Clients without elicitation.** A client that cannot show a form is answered with error `-32021`, and nothing runs. That is the safe default. The two-call fallback in the plan (a typed word passed as an argument) is **not built**. Until it is, such clients cannot use the six confirmed tools.
2. **Rate limit wiring.** The counter is tested. The check in `src/index.ts` is not tested over HTTP, only type-checked.
3. **R7 has no automated test.** It rests on the search above.
4. **The audit log does not record reads**, by design. A read that leaks data is not in the log.
5. **Not deployed.** Deploying needs the learner's go, the `CONFIRM_KEY` secret set in the Cloudflare account, and migration `0015` applied to the step 16 Neon branch.
6. **Local test password.** `vitest.config.ts` holds a throwaway password for the local test database on 127.0.0.1. It is not a secret for any real service.
