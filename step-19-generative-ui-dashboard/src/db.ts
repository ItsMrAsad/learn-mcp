import { env } from "cloudflare:workers";
import type { ServerContext } from "@modelcontextprotocol/server";
import type { Client } from "pg";
import { getTenant } from "./tenant";
import { withTenantTransaction, withoutTenantTransaction } from "./tenant-data";

// The Worker reaches Neon ONLY through Hyperdrive. Hyperdrive keeps a pool of
// warm connections near Neon, so opening a "connection" here is cheap even
// though a Worker can't keep one open between requests. The connection string
// comes from the binding (it logs in as stockroom_app, which has no BYPASSRLS),
// so the Worker holds no database password of its own.
/**
 * Runs `fn` inside ONE transaction for ONE company. The only way tools reach
 * the database.
 *
 * set_config('app.tenant_id', $1, true): the `true` makes the setting last
 * only until this transaction ends, so a pooled connection never carries this
 * company into the next request. The company is a query parameter, never
 * pasted into SQL. Row-level security reads it in every policy.
 */
export function withCompany<T>(orgId: string, fn: (db: Client) => Promise<T>): Promise<T> {
  return withTenantTransaction(env.HYPERDRIVE, orgId, fn);
}

/** The company comes from the verified token on this request, never from tool input. */
export function forTenant<T>(ctx: ServerContext, fn: (db: Client) => Promise<T>): Promise<T> {
  const tenant = getTenant(ctx);
  return withTenantTransaction(env[tenant.binding], tenant.orgId, fn);
}

/** Test helper for checking that queries with no company fail closed. */
export const withoutCompany = withoutTenantTransaction;
