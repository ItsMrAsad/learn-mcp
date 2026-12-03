import { env } from "cloudflare:workers";
import type { ServerContext } from "@modelcontextprotocol/server";
import { Client } from "pg";
import { getTenant } from "./tenant";

// The Worker reaches Neon ONLY through Hyperdrive. Hyperdrive keeps a pool of
// warm connections near Neon, so opening a "connection" here is cheap even
// though a Worker can't keep one open between requests. The connection string
// comes from the binding (it logs in as stockroom_app, which has no BYPASSRLS),
// so the Worker holds no database password of its own.
async function connect(): Promise<Client> {
  const db = new Client({ connectionString: env.HYPERDRIVE.connectionString });
  // Without a listener, a dropped connection is an unhandled error that can
  // crash the request. With one, it's logged and the query itself fails.
  db.on("error", (error) => console.error("database connection error:", error.message));
  await db.connect();
  return db;
}

/**
 * Runs `fn` inside ONE transaction for ONE company. The only way tools reach
 * the database.
 *
 * set_config('app.tenant_id', $1, true): the `true` makes the setting last
 * only until this transaction ends, so a pooled connection never carries this
 * company into the next request. The company is a query parameter, never
 * pasted into SQL. Row-level security reads it in every policy.
 */
export async function withCompany<T>(orgId: string, fn: (db: Client) => Promise<T>): Promise<T> {
  if (!orgId) throw new Error("No company set");
  const db = await connect();
  try {
    await db.query("BEGIN");
    await db.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
    const result = await fn(db);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await db.end().catch(() => {});
  }
}

/** The company comes from the verified token on this request, never from tool input. */
export function forTenant<T>(ctx: ServerContext, fn: (db: Client) => Promise<T>): Promise<T> {
  return withCompany(getTenant(ctx).orgId, fn);
}

/**
 * A connection with NO company set. Only describe_schema uses it: it reads
 * Postgres' catalog, not company rows. Any company table read through it sees
 * nothing, because the policies fail closed.
 */
export async function withoutCompany<T>(fn: (db: Client) => Promise<T>): Promise<T> {
  const db = await connect();
  try {
    return await fn(db);
  } finally {
    await db.end().catch(() => {});
  }
}
