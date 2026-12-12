import { describe, expect, it } from "vitest";
import { withCompany } from "../src/db";
import { createOrder } from "../src/orders";
import { asOwner, callTool, isError, seedSales, signUp, tenantFor } from "./helpers";

async function companyWithSales() {
  const u = await signUp("Clerk");
  await seedSales(u.orgId);
  return { ...u, tenant: await tenantFor(u.userId, u.orgId) };
}

const result = (body: any) => body.result.structuredContent;

describe("list_orders", () => {
  it("pages through every order exactly once, newest first", async () => {
    const { tenant } = await companyWithSales();
    const seen: any[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = result(await callTool(tenant, "list_orders", { limit: 50, ...(cursor ? { cursor } : {}) }));
      expect(page.orders.length).toBeLessThanOrEqual(50);
      seen.push(...page.orders);
      cursor = page.next_cursor ?? undefined;
      pages += 1;
    } while (cursor && pages < 10);

    expect(pages).toBe(3); // 129 orders = 50 + 50 + 29
    expect(seen).toHaveLength(129);
    expect(new Set(seen.map((o) => o.order_id)).size).toBe(129);
    const keys = seen.map((o) => `${o.order_date}#${String(o.order_id).padStart(10, "0")}`);
    expect(keys).toEqual([...keys].sort().reverse());
  });

  it("filters by customer and by date range", async () => {
    const { tenant } = await companyWithSales();
    const first = result(await callTool(tenant, "list_orders", { limit: 1 })).orders[0];
    const byCustomer = result(await callTool(tenant, "list_orders", { customer_id: first.customer_id, limit: 50 })).orders;
    expect(byCustomer.length).toBeGreaterThan(0);
    for (const o of byCustomer) expect(o.customer_id).toBe(first.customer_id);

    const march = result(await callTool(tenant, "list_orders", { date_from: "2026-03-01", date_to: "2026-03-31", limit: 50 })).orders;
    expect(march.length).toBeGreaterThan(0);
    for (const o of march) expect(o.order_date.startsWith("2026-03")).toBe(true);
  });

  it("refuses a made-up cursor with a clear message", async () => {
    const { tenant } = await companyWithSales();
    const body = await callTool(tenant, "list_orders", { cursor: "not-a-real-cursor" });
    expect(isError(body)).toBe(true);
    expect(body.result.content[0].text).toMatch(/cursor isn't valid/);
  });
});

describe("get_sales_summary", () => {
  it("totals by month to the whole year's 129 orders", async () => {
    const { tenant } = await companyWithSales();
    const s = result(await callTool(tenant, "get_sales_summary", { group_by: "month", limit: 24 }));
    expect(s.rows).toHaveLength(12);
    expect(s.totals.orders).toBe(129);
    expect(s.rows.reduce((n: number, r: any) => n + r.orders, 0)).toBe(129);
  });

  it("lists only the top groups but totals all of them", async () => {
    const { tenant } = await companyWithSales();
    const s = result(await callTool(tenant, "get_sales_summary", { group_by: "product", limit: 3 }));
    expect(s.rows).toHaveLength(3);
    expect(s.totals.groups).toBe(12);
    expect(s.rows[0].revenue).toBeGreaterThanOrEqual(s.rows[1].revenue);
  });
});

describe("create_order", () => {
  it("saves the order and its lines, copying today's list price", async () => {
    const { tenant, orgId } = await companyWithSales();
    const anyOrder = result(await callTool(tenant, "list_orders", { limit: 1 })).orders[0];
    const product = await asOwner((db) =>
      db.query(`SELECT product_id::int AS id, list_price::float8 AS price FROM products WHERE org_id = $1 ORDER BY product_id LIMIT 1`, [orgId]),
    );
    const { id, price } = product.rows[0];

    const body = await callTool(tenant, "create_order", {
      customer_id: anyOrder.customer_id,
      order_date: "2026-12-01",
      items: [{ product_id: id, quantity: 3 }],
    });
    expect(isError(body)).toBe(false);
    const order = result(body);
    expect(order.order_ref).toMatch(/^WEB-\d+$/);
    expect(order.lines[0].unit_price).toBe(price);
    expect(order.total).toBe(Math.round(price * 3 * 100) / 100);

    // It's really there: the newest order in the list.
    const newest = result(await callTool(tenant, "list_orders", { limit: 1 })).orders[0];
    expect(newest.order_id).toBe(order.order_id);
    expect(newest.lines).toBe(1);
  });

  it("refuses bad input with a clear, fixable message", async () => {
    const { tenant } = await companyWithSales();
    const dupe = await callTool(tenant, "create_order", {
      customer_id: 1,
      items: [{ product_id: 1, quantity: 1 }, { product_id: 1, quantity: 2 }],
    });
    expect(isError(dupe)).toBe(true);
    const zero = await callTool(tenant, "create_order", { customer_id: 1, items: [{ product_id: 1, quantity: 0 }] });
    expect(isError(zero)).toBe(true);
    const none = await callTool(tenant, "create_order", { customer_id: 1, items: [] });
    expect(isError(none)).toBe(true);
  });

  it("writes nothing when part of the order fails (one transaction)", async () => {
    const { orgId } = await companyWithSales();
    const count = () => asOwner((db) => db.query(`SELECT count(*)::int AS n FROM orders WHERE org_id = $1`, [orgId]));
    const before = (await count()).rows[0].n;
    const ids = await asOwner((db) =>
      db.query(
        `SELECT (SELECT customer_id::int FROM customers WHERE org_id = $1 LIMIT 1) AS c,
                (SELECT product_id::int FROM products WHERE org_id = $1 LIMIT 1) AS p`,
        [orgId],
      ),
    );
    // The order and its line are written, then something fails before COMMIT.
    await expect(
      withCompany(orgId, async (db) => {
        await createOrder(db, orgId, { customer_id: ids.rows[0].c, items: [{ product_id: ids.rows[0].p, quantity: 1 }] });
        throw new Error("simulated failure after the inserts");
      }),
    ).rejects.toThrow(/simulated/);
    expect((await count()).rows[0].n).toBe(before);
  });
});
