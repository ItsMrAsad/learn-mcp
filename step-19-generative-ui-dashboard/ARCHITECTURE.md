# Architecture: learn-mcp-step-19 (the Stockroom sales server)

These are the boundaries of this server. Each rule names the one file allowed to do a thing. `scripts/check-architecture.sh` searches `src/` for code outside those files, and CI runs it on every push.

Rules are decided by the learner. An agent may propose a change to a rule, but **never change a rule and the code it governs in the same commit**, so the rule change gets its own review.

| Rule | What it says | Only this file may | Why |
| --- | --- | --- | --- |
| R1 | Transactions and the company | `src/tenant-data.ts` opens a transaction (`BEGIN`) or sets `app.tenant_id` | Row-level security depends on one place that sets the company, per transaction. |
| R2 | The database driver | `src/tenant-data.ts` imports `pg` as a value. Other files import the type only | Tools never talk to Postgres directly. They go through `forTenant` in `src/db.ts`. |
| R3 | The settings cache | `src/company-settings.ts` reads or writes `SETTINGS_CACHE` (KV) | Its KV keys are built with the tenant helpers, so one company's settings cannot be read as another's. |
| R4 | Per-user objects | `src/draft-tools.ts` names a `UserState` object, using `tenantObjectName` | Object names come from the verified company and user, never from tool input. |
| R5 | The sign-in secret | `src/auth.ts` reads `BETTER_AUTH_SECRET` | One place signs sessions, so a leak has one place to look. |
| R6 | The confirmation key | `src/confirm.ts` and `src/retrieval-tools.ts` read `CONFIRM_KEY` | Confirmations have their own key, so the sign-in secret never signs a confirmation. |
| R7 | Tool inputs | No tool `inputSchema` in `src/*-tools.ts` or `src/server.ts` has `orgId`, `userId`, `org_id` or `user_id` | The company comes only from the verified token, never from the model or the user. |

## What the check cannot see

- A boundary crossed through a re-export, or a helper with a different name.
- A name built at run time, such as `env[name]`.
- Code outside `src/`: tests and widgets are not scanned.
- Whether a rule is the right rule. That is your decision.

## Changing a rule

1. Change the rule in this file, in its own commit, and say why in the message.
2. Run `npm run check:architecture`. It should now fail on the code that breaks the new rule.
3. Change the code in a second commit, until the check passes.
