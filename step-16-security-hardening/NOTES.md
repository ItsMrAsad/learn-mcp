https://learn-mcp-step-16.100xfoundershq.workers.dev/mcp

# Step 16 notes: Security hardening

## What I built

I copied Step 15 into `step-16-security-hardening` and gave it its own resources in my third Cloudflare account: a new D1 sign-in database, a KV namespace, two Hyperdrive configs (shared and enterprise), and four queues. The Worker is called `learn-mcp-step-16`.

First I wrote `SECURITY.md`, a threat model with ten ranked risks. Then I fixed each risk and wrote a test for it:

- **R1, confirmations.** `remove_member`, `approve_report`, `update_company_playbook`, `update_company_settings`, `bulk_import_orders` and `clear_draft` now ask me to type a word before they run. The question is sealed with HMAC, so the model cannot forge the answer. The seal is tied to my company, my user, the tool and the arguments, and it expires after five minutes. The old `confirmed: true` flag is gone.
- **R2, untrusted text.** Customer names, member names, product names and policy text are wrapped in `<untrusted_data>` tags, and `<` and `>` are escaped. A test puts an instruction inside a customer name and checks that reading it changes nothing.
- **R3, scopes.** Every tool needs one of three scopes: read, write or admin. A connection without the right scope is refused.
- **R4, background work.** I checked the import queue and the report workflow. Both re-read my role before each write, and the existing tests cover removal. I did not need to change them.
- **R5, audit log.** A new `audit_log` table records who, which tool, the outcome and the request ID for every change. It never stores the arguments. The table is append-only.
- **R6, rate limit.** Every `/mcp` call now counts against 240 calls per person per minute.
- **R7, widgets.** The widgets show text through React, which escapes it. I searched the code for raw HTML and found none.
- **R8, secrets.** `npm run check:secrets` scans the step's files for passwords and keys. `SECURITY.md` has a rotation plan for each secret.
- **R9, client metadata.** The metadata URL must be plain HTTPS on a public host name. I added ten tests for the refusals.

The full suite passed: 21 files and 141 tests. Typecheck passed too.

## Screenshots

- `claude.png`: Claude listing my company and my role as admin.
- `claude-no-orders.png`: Claude's order list. "No orders match" is correct here, because the new company has no sales data yet.
- `chatgpt.png`: ChatGPT showing the company, my role and the connection as active. I blanked a personal notification in the corner.
- `chatgpt-not-connected.png`: the first ChatGPT attempt, where it said its connector actions were not available.

## What happened, and how I got past it

1. **The first deploy did not start.** I expected the secrets to be set first, but the Worker did not exist yet. Cloudflare creates the Worker on the first deploy, so the secret command had nothing to attach to. I used `cf deploy --secrets-file` instead, so the secrets go up in the same deploy.
2. **No workers.dev subdomain.** The deploy stopped because this account had no `workers.dev` subdomain. The onboarding link I was given returned a 404, so I used the Workers & Pages page instead. The account already had `100xfoundershq.workers.dev`.
3. **Wrong address in the config.** The config still had my old subdomain, so sign-in would have failed. I changed it to the new one, then deployed.
4. **Claude said it could not find the server.** [Confirm: what I changed to fix this. I think it was the address I typed, but I have not yet checked that.]
5. **ChatGPT said its connector actions were not available.** [Confirm: what I changed to fix this: reconnecting, starting a new chat, or turning Stockroom on in the chat.]
6. **The migration.** I put the owner connection string in `.env.owner`, which Git ignores, and ran the migration for the shared database and then for the enterprise database. Both now have the `audit_log` table.

## What I learned

- Check which account your browser is signed in to before you copy a dashboard link. The link is tied to one account, and the page can show a 404 if you're in the wrong one.
- A secret can only be set after its Worker exists, so for a new Worker, upload the secrets with the first deploy.
- Give every test a clear pass or fail. Some of my tests check the counter directly, not the HTTP route, so I still need a live check for that.

## Suggestions

- Add an HTTP test for the rate limit, so the check in `src/index.ts` is tested as well as the counter.
- Add a test for the two-call fallback for clients without a form. It is not built yet, so those clients cannot use the six confirmed tools.
- Make the role check in `list_my_companies` show the role directly. Right now Claude had to infer it from the member list.

## Reflection

[Write your own answers here, in your own words: what I learned, what was hard and how I got past it, and what I will learn next on my own.]
