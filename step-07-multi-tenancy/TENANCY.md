# Stockroom tenancy decision

**Status:** Tenant routing, company settings and membership tools are implemented and the Worker is deployed. The learner's signed-in Claude and ChatGPT checks are pending.

## Isolation options

| Model | Isolation and compliance | Cost and noisy neighbours | Migrations and restore |
| --- | --- | --- | --- |
| Shared tables with row-level security (RLS) | Each row belongs to a company. RLS enforces the company boundary for the Worker role. Data and infrastructure are still shared. | One database and pool are simple to operate. A busy company can consume resources other companies use. | One migration target. Restoring one company takes a scoped export and recovery process because a database restore affects everyone. |
| Schema per company | Separate namespaces and grants provide a logical boundary. Routing and permissions must stay correct for every schema. | Compute and connections are still shared. More schemas mean more objects to track. | Apply and track changes in each schema. A schema export is possible, but database-level restore still affects all schemas. |
| Dedicated Neon database or project | Separate databases and connection credentials give the enterprise customer a data boundary. A separate project can also provide independent compute, region choice and project-level recovery. | More bindings and databases to provision and monitor. A separate database within the same compute still shares that compute. | Each database needs the same migrations. Export and recovery can be scoped to an individual customer, with independent point-in-time recovery when it has its own project. |

**Decision.** Use shared tables with forced RLS for the standard tier and a fresh dedicated Neon database for the enterprise demonstration. Prefer a separate Neon project for the dedicated database if it fits the learner's bootcamp account. A branch belongs to a bootcamp step. It does not determine who can see a customer's data. Keep Step 07's shared database on `step-07`, branched from `step-06`. Initialize the dedicated database from migrations and enterprise-only demo data.

Sources: [The AI Agent Factory, lesson 19.7](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/three-ways-to-keep-data-apart/), [Neon multitenancy guide](https://neon.com/docs/guides/multitenancy), and [PostgreSQL row security policies](https://www.postgresql.org/docs/current/ddl-rowsecurity.html).

## How a request stays in its company

1. Keep Step 06's `/mcp` token verification and company picker. Read the user and company from the verified token, then re-read Better Auth membership and role in D1 on every request. Removal blocks the next call. Demotion removes admin powers on the next call. To use another company, reconnect and pick it during sign-in.
2. After the membership check, resolve the tier from an operator-managed `tenants` catalog in shared Neon. Use the fixed shared binding for this lookup, a transaction scoped to the verified company, and RLS. D1 remains for auth. A company with no assignment uses the shared tier. A configured dedicated tenant with an invalid binding or a broken connection gets a clear error, with no fallback to shared data. The connector role can read its catalog row but cannot change routing. Keep the supported binding names in a server-side allowlist.
3. Extend the existing tenant context with the tier and pass it to every handler. Centralize routing behind `forTenant`. Both databases use the same numbered migrations, a connector role without `BYPASSRLS`, and forced RLS with `USING` and `WITH CHECK`. Set `app.tenant_id` inside each transaction. Keep explicit company filters on business queries and disable Hyperdrive query caching. Run migrations against every configured database using operator-only credentials outside Git.

## Where company data goes

| Surface | Planned boundary |
| --- | --- |
| Sales, comparisons and orders | Run the existing business tools through `forTenant` on the selected binding. Route `describe_schema` through the same tenant data layer and return only the expected business schema. Keep write validation and order creation in one transaction. |
| Company settings | Store currency, fiscal-year start and sales threshold in Neon under RLS. Only admins may update. Cache by company using `org:<orgId>:settings` and invalidate after a successful update. Treat KV as an eventually consistent cache. Access decisions always use the current D1 membership. |
| Company list and membership | `list_my_companies` lists only memberships for the verified user. Admin tools resolve the invitee or removable member within the verified company. Tool inputs carry no company ID or user ID. The MCP tool removes only ordinary members, so it cannot remove the final admin. Use the authorized browser or operator process to manage administrators or close a company. |
| Invitations and sign-in | Use the Better Auth organization data model and a signed-in acceptance page. Require a pending, unexpired invitation and a verified session email matching the invitee on every acceptance path. Share the invitation out of band. The server sends no email. For the bootcamp test accounts, the operator can create a short-lived Better Auth verification link locally and deliver it privately to the exact mailbox. The recipient opens the link to verify ownership. Local tests use the same verification endpoint. Per-company OIDC is optional in this step. |
| Resources and prompts | The current server registers neither. Keep the tenant context available to both handlers when added. Verify that old or guessed URIs cannot return data. |
| Logs and future work | Use tenant-prefixed fields along with a request ID and outcome. Exclude tokens, credentials, raw inputs and returned records. Add helpers for company and per-user names and the `{ orgId, userId, requestId }` envelope that later steps will validate before touching data. |

Sources: [The AI Agent Factory, lesson 18.10](https://agentfactory.panaversity.org/building-ai-workers/securing-connectors/where-the-tenant-comes-from/), [lesson 18.12](https://agentfactory.panaversity.org/building-ai-workers/securing-connectors/what-else-carries-the-company/), [lesson 19.11](https://agentfactory.panaversity.org/building-ai-workers/business-data-and-retrieval/each-companys-own-rules-and-data/), and [Better Auth organization invitations](https://better-auth.com/docs/plugins/organization#accept-invitation).

## Evidence required before tagging

- Keep the existing suite passing. Use separate local databases for the shared and dedicated cases and distinguish their fixtures so a wrong route is visible. Put two companies into the shared database as well, so testing RLS does not depend only on physical separation.
- Cover guessed order and customer IDs, unscoped queries, cross-company writes, cache key separation, unknown resource URIs, and an unresolved or unavailable dedicated binding. Check that a pooled connection cannot keep the previous transaction's tenant.
- Cover member and admin permissions, a valid token after removal or demotion, reconnecting to a company the user belongs to, refusal for a company the user cannot join, and invitation acceptance rules. Confirm settings and data in both tiers.
- For the live check, use a member and an admin, plus someone who belongs to two companies. Test both company choices in Claude and ChatGPT. Verify which database answered without exposing connection details, and save screenshots that show the tenant boundary.

**Local results.** Typechecking passed, all 68 tests passed across seven files, and Wrangler's deployment dry run bundled the Worker with all expected bindings. The Workers tests use independent PGlite databases for the shared and dedicated bindings. They check routing, cross-company order lookups, settings and cache separation, demotion and removal, and verified-email invitation acceptance. A test originally failed because two test files claimed the same dedicated slot. Each test file now releases its own assignment.

**Cloud setup results.** Verified distinct Step 07 Neon endpoints, applied the catalog and settings migrations to both databases, and confirmed both Hyperdrive configurations use `stockroom_app` with query caching disabled. Both migrations passed in the separate Step 07 D1 database, and a new KV namespace is bound for settings. The live Worker returned the expected OAuth challenge for an anonymous MCP request. Its discovery metadata named the correct MCP URL, and the sign-in and invitation pages returned HTTP 200.

**Live database results.** After seeding, read-only queries checked each company in both databases. The tenant catalog assigned the Shared company to the shared tier and the Enterprise company to the dedicated tier.

| Test company | Orders in shared Neon | Orders in dedicated Neon | Order ID for client checks |
| --- | ---: | ---: | ---: |
| Shared | 129 | 0 | 646 |
| Enterprise | 0 | 129 | 130 |

**Live client results.** Both Claude and ChatGPT returned the active company and its PKR settings after sign-in. The Enterprise admin created an invitation in ChatGPT. After email verification, the Shared account accepted the invitation and saw both companies when reconnecting in Claude. With Enterprise selected, Claude retrieved order `130` and returned `No orders match.` for Shared order `646`. The same Enterprise member then tried `update_company_settings` and received `Forbidden (403): only a current company admin can do this.`

In ChatGPT, the Enterprise admin retrieved order `130`, got no match for order `646`, and saved the existing Enterprise settings successfully. ChatGPT kept reconnecting as the Enterprise account, so the Shared admin invited that account as a member. After verifying the Enterprise account’s email and accepting, the user reconnected in ChatGPT with the same login and selected the Shared company. ChatGPT then retrieved order `646` and returned an empty result for order `130`. The [live screenshots](NOTES.md#live-screenshots) show the client results.
