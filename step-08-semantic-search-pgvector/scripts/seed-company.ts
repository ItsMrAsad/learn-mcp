// After the intended demo user signs in once, seed their personal company.
// Usage: npm run db:seed -- user@example.com shared|enterprise
// Read-only check: npm run db:locate -- user@example.com
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import type pg from "pg";
import { z } from "zod";
import { d1DatabaseId } from "../cloudflare.config.ts";
import { checkProductionOrigins, connectAsOwner } from "./owner-env.ts";

const [first, second, ...extra] = process.argv.slice(2);
const locate = first === "--locate";
const email = z.email().safeParse(locate ? second : first);
const tier = second;
if (!email.success || extra.length > 0 || (!locate && tier !== "shared" && tier !== "enterprise")) {
  throw new Error("Use npm run db:seed -- your-test-email@example.com shared|enterprise or npm run db:locate -- your-test-email@example.com.");
}
if (locate || tier === "enterprise") checkProductionOrigins();

const sql = `SELECT o.id AS org_id FROM organization o
  JOIN user u ON o.slug = 'personal-' || lower(u.id)
  JOIN member m ON m.organizationId = o.id AND m.userId = u.id
  WHERE lower(u.email) = ?`;
const raw = execFileSync(process.execPath, [
  join(import.meta.dirname, "../node_modules/cf/bin/cf"),
  "d1", "query", d1DatabaseId, "--quiet",
  "--body", JSON.stringify({ sql, params: [email.data.toLowerCase()] }),
], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const queryResults = z.array(z.object({
  success: z.literal(true).optional(),
  results: z.array(z.object({ org_id: z.string().min(1) })),
}));
const output = z.union([queryResults, z.object({ result: queryResults })]).parse(JSON.parse(raw));
const result = Array.isArray(output) ? output : output.result;
const company = result[0]?.results[0];
if (!company) throw new Error("No personal company found for that account. Sign in to Step 08 first.");
const orgId = company.org_id;

if (locate) {
  for (const target of ["prod", "enterprise"] as const) {
    const db = await connectAsOwner(target);
    try {
      await db.query("BEGIN READ ONLY");
      await db.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
      const { rows: [summary] } = await db.query<{ orders: number; currency: string | null }>(
        `SELECT (SELECT count(*)::int FROM orders WHERE org_id = $1) AS orders,
                (SELECT currency FROM company_settings WHERE org_id = $1) AS currency`, [orgId],
      );
      await db.query("COMMIT");
      console.log(`${target === "prod" ? "shared" : "enterprise"}: ${summary.orders} orders, saved currency ${summary.currency ?? "none"}`);
    } finally {
      await db.end();
    }
  }
  process.exit(0);
}

async function seed(db: pg.Client): Promise<number> {
  await db.query("SELECT staging.seed_company($1)", [orgId]);
  await db.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
  const { rows: [total] } = await db.query<{ count: number }>("SELECT count(*)::int AS count FROM orders WHERE org_id = $1", [orgId]);
  return total.count;
}

const shared = await connectAsOwner("prod");
try {
  await shared.query("BEGIN");
  await shared.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
  // The operator scripts use this lock to serialize the single demo enterprise assignment.
  await shared.query("SELECT pg_advisory_xact_lock(70301)");
  const { rows: [route] } = await shared.query<{ tier: string; binding_name: string }>(
    "SELECT tier, binding_name FROM tenants WHERE org_id = $1", [orgId],
  );
  const requested = tier === "enterprise" ? "dedicated" : "shared";
  const binding = tier === "enterprise" ? "HYPERDRIVE_ENTERPRISE_STEP_08" : "HYPERDRIVE";
  if (route && (route.tier !== requested || route.binding_name !== binding)) {
    throw new Error("This company is already assigned to a different database. Use a fresh Step 08 company.");
  }
  let count: number;
  if (tier === "enterprise") {
    const { rows: [check] } = await shared.query<{ occupied: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM orders WHERE org_id = $1)
         OR EXISTS (SELECT 1 FROM company_settings WHERE org_id = $1) AS occupied`, [orgId],
    );
    if (check.occupied) throw new Error("Use a fresh enterprise test company with no existing shared sales or settings.");
    await shared.query(
      `INSERT INTO tenants VALUES ($1, 'dedicated', $2)
       ON CONFLICT (org_id) DO NOTHING`, [orgId, binding],
    );
    const enterprise = await connectAsOwner("enterprise");
    try {
      await enterprise.query("BEGIN");
      count = await seed(enterprise);
      await enterprise.query("COMMIT");
    } finally {
      await enterprise.end();
    }
  } else {
    await shared.query("INSERT INTO tenants VALUES ($1, 'shared', 'HYPERDRIVE') ON CONFLICT (org_id) DO NOTHING", [orgId]);
    count = await seed(shared);
  }
  await shared.query("COMMIT");
  console.log(`${tier}: ${count} demo orders ready for company ${orgId}`);
} catch (error) {
  await shared.query("ROLLBACK").catch(() => {});
  throw error;
} finally {
  await shared.end();
}
