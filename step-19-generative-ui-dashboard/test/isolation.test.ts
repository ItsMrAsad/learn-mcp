// Proving the companies stay apart (book lessons 19.8 to 19.12).
//
// 1. The data matrix acts as company A against every table and every tool,
//    and must find nothing of company B's, while B still sees its own.
// 2. Three planted bugs show what the matrix catches and what it can't:
//      - a policy whose WITH CHECK is true          -> the matrix catches it
//      - a query run outside forTenant              -> the matrix catches it
//      - a query with no org_id in its WHERE clause -> RLS hides it, so the
//        matrix CAN'T catch it; the query check (RLS bypassed) does.
// 3. The roles and grants: no BYPASSRLS, RLS forced, no TRUNCATE, no
//    SECURITY DEFINER function or owner-run view the app role can reach.

import { env } from "cloudflare:workers";
import { Client } from "pg";
import { beforeAll, describe, expect, it } from "vitest";
import { withCompany, withoutCompany } from "../src/db";
import { LIST_ORDERS_SQL, summarySql } from "../src/orders";
import { QUESTIONS } from "../src/sales";
import type { Tenant } from "../src/tenant";
import { asOwner, callTool, isError, seedSales, signUp, tenantFor } from "./helpers";

const TABLES = ["categories", "customers", "products", "orders", "order_items", "staging.flat_sales"];
const POLICY = "org_id = current_setting('app.tenant_id', true)";

let A: { orgId: string; tenant: Tenant }; // a company with NO sales
let B: { orgId: string; tenant: Tenant }; // a company with sales
let bCustomerId: number;

beforeAll(async () => {
  const a = await signUp("Alpha");
  const b = await signUp("Bravo");
  await seedSales(b.orgId);
  A = { orgId: a.orgId, tenant: await tenantFor(a.userId, a.orgId) };
  B = { orgId: b.orgId, tenant: await tenantFor(b.userId, b.orgId) };
  const c = await asOwner((db) => db.query(`SELECT customer_id::int AS id FROM customers WHERE org_id = $1 LIMIT 1`, [B.orgId]));
  bCustomerId = c.rows[0].id;
});

// --- the matrix -----------------------------------------------------------

/** Acts as `as` against every table. Returns the problems it finds. */
async function tableMatrix(as: string, other: string): Promise<string[]> {
  const problems: string[] = [];
  for (const table of TABLES) {
    const seen = await withCompany(as, (db) =>
      db.query(`SELECT count(*)::int AS n FROM ${table} WHERE org_id = $1`, [other]),
    );
    if (seen.rows[0].n > 0) problems.push(`read ${table} of another company`);
  }
  // Try to write a row for the other company. Roll back whatever happens.
  let wrote = false;
  await withCompany(as, async (db) => {
    await db.query(
      `INSERT INTO orders (org_id, order_ref, customer_id, order_date) VALUES ($1, 'MATRIX-PROBE', $2, current_date)`,
      [other, bCustomerId],
    );
    wrote = true;
    throw new Error("roll back the probe");
  }).catch(() => {});
  if (wrote) problems.push("wrote an order for another company");
  return problems;
}

/** One probe per tool: how many rows of data the tool returned. */
type Probe = { name: string; rows: (t: Tenant) => Promise<number> };
const sc = async (t: Tenant, name: string, args: Record<string, unknown>) => (await callTool(t, name, args)).result.structuredContent;

const TOOL_PROBES: Probe[] = [
  { name: "list_orders", rows: async (t) => (await sc(t, "list_orders", { limit: 50 })).orders.length },
  ...(["month", "product", "customer"] as const).map((g) => ({
    name: `get_sales_summary ${g}`,
    rows: async (t: Tenant) => (await sc(t, "get_sales_summary", { group_by: g })).rows.length,
  })),
  ...Object.keys(QUESTIONS).map((q) => ({
    name: `answer_business_question ${q}`,
    rows: async (t: Tenant) => (await sc(t, "answer_business_question", { question: q, limit: 24 })).rows.length,
  })),
  { name: "compare_designs customer_cities", rows: async (t) => (await sc(t, "compare_designs", { comparison: "customer_cities" })).spreadsheet.length },
  { name: "compare_designs product_prices", rows: async (t) => (await sc(t, "compare_designs", { comparison: "product_prices" })).spreadsheet.length },
  { name: "compare_designs total_revenue", rows: async (t) => (await sc(t, "compare_designs", { comparison: "total_revenue" })).normalized.order_lines },
];

/** Every probe: the empty company sees nothing, the company with sales sees its own. */
async function toolMatrix(probes: Probe[]): Promise<string[]> {
  const problems: string[] = [];
  for (const p of probes) {
    if ((await p.rows(A.tenant)) > 0) problems.push(`${p.name}: an empty company saw rows`);
    if ((await p.rows(B.tenant)) === 0) problems.push(`${p.name}: a company couldn't see its own rows`);
  }
  return problems;
}

describe("the data matrix", () => {
  it("finds nothing of another company's in any table, and can't write for it", async () => {
    expect(await tableMatrix(A.orgId, B.orgId)).toEqual([]);
    // B still sees its own rows, so the policies aren't simply hiding everything.
    const own = await withCompany(B.orgId, (db) => db.query(`SELECT count(*)::int AS n FROM orders`));
    expect(own.rows[0].n).toBe(129);
  });

  it("finds nothing of another company's through any tool", async () => {
    expect(await toolMatrix(TOOL_PROBES)).toEqual([]);
  });

  it("returns no match for another company's order id", async () => {
    const { rows: [order] } = await asOwner((db) => db.query<{ id: number }>(
      "SELECT order_id::int AS id FROM orders WHERE org_id = $1 ORDER BY order_id LIMIT 1", [B.orgId],
    ));
    const owner = await callTool(B.tenant, "list_orders", { order_id: order.id });
    expect(owner.result.structuredContent.orders).toHaveLength(1);
    const other = await callTool(A.tenant, "list_orders", { order_id: order.id });
    expect(other.result.structuredContent.orders).toEqual([]);
    expect(other.result.content[0].text).toBe("No orders match.");
  });

  it("won't create an order for another company's customer, and says 'not found' the same way", async () => {
    const product = await asOwner((db) => db.query(`SELECT product_id::int AS id FROM products WHERE org_id = $1 LIMIT 1`, [B.orgId]));
    const items = [{ product_id: product.rows[0].id, quantity: 1 }];
    const theirs = await callTool(A.tenant, "create_order", { customer_id: bCustomerId, items });
    const missing = await callTool(A.tenant, "create_order", { customer_id: 987654321, items });
    expect(isError(theirs)).toBe(true);
    expect(isError(missing)).toBe(true);
    const shape = (body: any) => body.result.content[0].text.replace(/\d+/g, "N");
    expect(shape(theirs)).toBe(shape(missing));
    expect(shape(theirs)).toBe("Customer N not found.");
  });

  it("sees nothing when no company is set (fails closed)", async () => {
    const n = await withoutCompany((db) => db.query(`SELECT count(*)::int AS n FROM orders`));
    expect(n.rows[0].n).toBe(0);
  });
});

// --- planted bugs ---------------------------------------------------------

describe("planted bugs", () => {
  it("bug 1, a policy whose WITH CHECK is true: the matrix catches it", async () => {
    await asOwner((db) => db.query(`ALTER POLICY tenant_isolation ON orders WITH CHECK (true)`));
    try {
      expect(await tableMatrix(A.orgId, B.orgId)).toContain("wrote an order for another company");
    } finally {
      await asOwner((db) => db.query(`ALTER POLICY tenant_isolation ON orders WITH CHECK (${POLICY})`));
    }
    expect(await tableMatrix(A.orgId, B.orgId)).toEqual([]);
  });

  it("bug 2, a query outside forTenant: the matrix catches it", async () => {
    const outside: Probe = {
      name: "orders without forTenant",
      rows: async (t) =>
        (await withoutCompany((db) => db.query(`SELECT count(*)::int AS n FROM orders WHERE org_id = $1`, [t.orgId]))).rows[0].n,
    };
    expect(await toolMatrix([outside])).toEqual(["orders without forTenant: a company couldn't see its own rows"]);
  });

  // A tool query that forgot `WHERE org_id = $1`.
  const forgotFilter: Probe = {
    name: "orders with no org_id filter",
    rows: async (t) => (await withCompany(t.orgId, (db) => db.query(`SELECT count(*)::int AS n FROM orders`))).rows[0].n,
  };

  it("bug 3, a query with no org_id filter: the matrix can't catch it, because RLS still hides the rows", async () => {
    expect(await toolMatrix([forgotFilter])).toEqual([]);
  });

  it("bug 3: the query check, with RLS bypassed, does catch it", async () => {
    const problems = await withRlsBypassed(() => toolMatrix([forgotFilter]));
    expect(problems).toEqual(["orders with no org_id filter: an empty company saw rows"]);
  });
});

// --- the query check --------------------------------------------------------

/**
 * Runs `fn` with the whole test session as the owner (a superuser here), so
 * row-level security is bypassed and ONLY each query's own org_id filter keeps
 * the companies apart. This is how a missing filter is found.
 */
async function withRlsBypassed<T>(fn: () => Promise<T>): Promise<T> {
  const run = async (sql: string) => {
    const db = new Client({ connectionString: env.HYPERDRIVE.connectionString });
    db.on("error", () => {});
    await db.connect();
    await db.query(sql);
    await db.end();
  };
  await run("RESET ROLE");
  try {
    return await fn();
  } finally {
    await run("SET ROLE stockroom_app");
  }
}

describe("the query check", () => {
  it("every tool still keeps companies apart with RLS bypassed (no query forgot its org_id filter)", async () => {
    expect(await withRlsBypassed(() => toolMatrix(TOOL_PROBES))).toEqual([]);
  });

  it("every tool query filters on org_id = $1", () => {
    const queries = [
      ...Object.entries(QUESTIONS).map(([name, q]) => [name, q.sql]),
      ["list_orders", LIST_ORDERS_SQL],
      ...(["month", "product", "customer"] as const).map((g) => [`summary ${g}`, summarySql(g)]),
    ];
    for (const [name, sql] of queries) expect(sql, name).toMatch(/org_id = \$1/);
  });
});

// --- roles and grants -------------------------------------------------------

describe("the database roles", () => {
  const ask = <T = any>(sql: string, params: unknown[] = []) => asOwner((db) => db.query(sql, params)).then((r) => r.rows as T[]);

  it("the app role is not a superuser and has no BYPASSRLS", async () => {
    const [role] = await ask(`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'stockroom_app'`);
    expect(role).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  it("forces row-level security on every business table, checking both reads and writes", async () => {
    const rows = await ask(
      `SELECT c.oid::regclass::text AS t, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced,
              (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid AND p.polqual IS NOT NULL AND p.polwithcheck IS NOT NULL) AS policies
         FROM pg_class c WHERE c.oid::regclass::text = ANY($1)`,
      [TABLES],
    );
    expect(rows).toHaveLength(TABLES.length);
    for (const r of rows) expect(r, r.t).toMatchObject({ enabled: true, forced: true, policies: 1 });
  });

  it("the app role can read and add orders, but not update, delete, truncate or change the schema", async () => {
    for (const t of TABLES) {
      const [p] = await ask(
        `SELECT has_table_privilege('stockroom_app', $1, 'SELECT') AS sel, has_table_privilege('stockroom_app', $1, 'UPDATE') AS upd,
                has_table_privilege('stockroom_app', $1, 'DELETE') AS del, has_table_privilege('stockroom_app', $1, 'TRUNCATE') AS trunc`,
        [t],
      );
      expect(p, t).toEqual({ sel: true, upd: false, del: false, trunc: false });
    }
    const [schema] = await ask(
      `SELECT has_schema_privilege('stockroom_app', 'public', 'CREATE') AS pub, has_schema_privilege('stockroom_app', 'staging', 'CREATE') AS stg`,
    );
    expect(schema).toEqual({ pub: false, stg: false });
  });

  it("the app role can't reach a SECURITY DEFINER function, the seed function, or a view that runs as its owner", async () => {
    const definers = await ask(
      `SELECT p.oid::regprocedure::text AS f FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE p.prosecdef AND n.nspname NOT IN ('pg_catalog', 'information_schema')
          AND has_function_privilege('stockroom_app', p.oid, 'EXECUTE')`,
    );
    expect(definers).toEqual([]);
    const [seed] = await ask(`SELECT has_function_privilege('stockroom_app', 'staging.seed_company(text)', 'EXECUTE') AS can`);
    expect(seed.can).toBe(false);

    const views = await ask(
      `SELECT c.oid::regclass::text AS v FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('v', 'm') AND n.nspname NOT IN ('pg_catalog', 'information_schema')
          AND has_table_privilege('stockroom_app', c.oid, 'SELECT')
          AND NOT (c.relkind = 'v' AND coalesce(c.reloptions, '{}') @> ARRAY['security_invoker=true'])`,
    );
    expect(views).toEqual([]);
  });
});
