import { env, tracing } from "cloudflare:workers";
import { Client } from "pg";

export type TenantRoute =
  | { tier: "shared"; binding: "HYPERDRIVE" }
  | { tier: "dedicated"; binding: "HYPERDRIVE_ENTERPRISE" };

export class TenantDatabaseUnavailable extends Error {}

async function connect(binding: Hyperdrive | undefined): Promise<Client> {
  if (!binding) throw new TenantDatabaseUnavailable("The company's database is not configured.");
  const db = new Client({ connectionString: binding.connectionString, connectionTimeoutMillis: 5000 });
  // A connection can emit an error after a query rejects. Report it through
  // the request's error handler, without logging raw database messages here.
  db.on("error", () => {});
  try {
    await db.connect();
    return db;
  } catch (error) {
    await db.end().catch(() => {});
    throw error;
  }
}

/** Postgres forgets the company at COMMIT or ROLLBACK, even with pooled connections. */
export async function withTenantTransaction<T>(
  binding: Hyperdrive | undefined,
  orgId: string,
  work: (db: Client) => Promise<T>,
): Promise<T> {
  if (!orgId) throw new Error("No company set");
  // Step 17: each transaction is a span, so a slow trace shows the time spent waiting on Neon.
  return tracing.enterSpan("neon.transaction", async () => {
    const db = await connect(binding);
    try {
      await db.query("BEGIN");
      await db.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
      const result = await work(db);
      await db.query("COMMIT");
      return result;
    } catch (error) {
      await db.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      await db.end().catch(() => {});
    }
  });
}

export async function resolveRoute(orgId: string): Promise<TenantRoute> {
  return withTenantTransaction(env.HYPERDRIVE, orgId, async (db) => {
    const { rows: [row] } = await db.query<{ tier: string; binding_name: string }>(
      "SELECT tier, binding_name FROM public.tenants WHERE org_id = $1", [orgId],
    );
    if (!row || (row.tier === "shared" && row.binding_name === "HYPERDRIVE")) {
      return { tier: "shared", binding: "HYPERDRIVE" };
    }
    if (row.tier === "dedicated" && row.binding_name === "HYPERDRIVE_ENTERPRISE_STEP_09" && env.HYPERDRIVE_ENTERPRISE) {
      return { tier: "dedicated", binding: "HYPERDRIVE_ENTERPRISE" };
    }
    throw new TenantDatabaseUnavailable("The company's database is not configured.");
  });
}

/** Used by tests that check the database policy with no tenant set. */
export async function withoutTenantTransaction<T>(work: (db: Client) => Promise<T>): Promise<T> {
  const db = await connect(env.HYPERDRIVE);
  try {
    return await work(db);
  } finally {
    await db.end().catch(() => {});
  }
}
