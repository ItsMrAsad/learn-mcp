import { describe, expect, it } from "vitest";
import { publishEvent } from "../src/events";
import { asOwner, callTool, isError, seedSales, signUp, tenantFor } from "./helpers";

// Each company gets its own sales data and its own user, so the event lists
// in these tests only ever hold this test's events.
async function company(name: string) {
  const u = await signUp(name);
  await seedSales(u.orgId);
  return { ...u, tenant: await tenantFor(u.userId, u.orgId) };
}

// The first customer and product in a company, read as the owner so the test can pick real IDs.
async function firstIds(orgId: string) {
  const c = await asOwner((db) => db.query<{ id: number }>(`SELECT customer_id::int AS id FROM customers WHERE org_id = $1 ORDER BY customer_id LIMIT 1`, [orgId]));
  const p = await asOwner((db) => db.query<{ id: number }>(`SELECT product_id::int AS id FROM products WHERE org_id = $1 ORDER BY product_id LIMIT 1`, [orgId]));
  return { customer: c.rows[0].id, product: p.rows[0].id };
}

async function createOrder(tenant: Awaited<ReturnType<typeof company>>["tenant"], orderDate: string) {
  const ids = await firstIds(tenant.orgId);
  const body = await callTool(tenant, "create_order", {
    customer_id: ids.customer,
    order_date: orderDate,
    items: [{ product_id: ids.product, quantity: 2 }],
  });
  expect(isError(body)).toBe(false);
  return body.result.structuredContent as { order_id: number };
}

const events = (body: any) => body.result.structuredContent.events as any[];

describe("order.created", () => {
  it("is listed to a subscriber, with IDs and totals and no full customer record", async () => {
    const a = await company("Ada");
    await callTool(a.tenant, "subscribe_to_events", { event_types: ["order.created"] });
    const order = await createOrder(a.tenant, "2026-06-15");

    const list = events(await callTool(a.tenant, "list_recent_events", { limit: 5 }));
    const mine = list.find((e) => e.type === "order.created" && e.payload.order_id === order.order_id);
    expect(mine).toBeDefined();
    expect(Object.keys(mine.payload).sort()).toEqual(
      ["customer_id", "customer_name", "line_count", "order_date", "order_id", "order_ref", "total"].sort(),
    );
    expect(mine.event_id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("is not listed to someone who has not subscribed", async () => {
    const b = await company("Bo");
    const body = await callTool(b.tenant, "list_recent_events", { limit: 5 });
    expect(body.result.structuredContent.events).toEqual([]);
    expect(body.result.content[0].text).toMatch(/no event subscriptions/);
  });
});

describe("tenant isolation for events", () => {
  it("one company never receives another company's events", async () => {
    const a = await company("Cleo");
    const b = await company("Dev");
    await callTool(a.tenant, "subscribe_to_events", { event_types: ["order.created"] });
    await callTool(b.tenant, "subscribe_to_events", { event_types: ["order.created"] });

    const orderA = await createOrder(a.tenant, "2026-06-16");

    const seenByB = events(await callTool(b.tenant, "list_recent_events", { limit: 50 }));
    expect(seenByB.some((e) => e.payload.order_id === orderA.order_id)).toBe(false);

    const seenByA = events(await callTool(a.tenant, "list_recent_events", { limit: 50 }));
    expect(seenByA.some((e) => e.payload.order_id === orderA.order_id)).toBe(true);
  });

  it("subscriptions are per user: one user's choice does not change another's", async () => {
    const c = await company("Eli");
    const d = await company("Fay");
    await callTool(c.tenant, "subscribe_to_events", { event_types: ["sales.threshold_reached"] });
    const dBody = await callTool(d.tenant, "list_recent_events", { limit: 5 });
    expect(dBody.result.structuredContent.events).toEqual([]);
  });

  it("a user can only ask for types they subscribed to", async () => {
    const e = await company("Gus");
    await callTool(e.tenant, "subscribe_to_events", { event_types: ["order.created"] });
    const body = await callTool(e.tenant, "list_recent_events", { event_types: ["sales.threshold_reached"] });
    expect(body.result.structuredContent.events).toEqual([]);
    expect(body.result.content[0].text).toMatch(/not subscribed/);
  });
});

describe("sales.threshold_reached", () => {
  it("is sent once a month, however many orders cross the line", async () => {
    const f = await company("Hana");
    await callTool(f.tenant, "subscribe_to_events", { event_types: ["sales.threshold_reached"] });
    // A threshold of 1 is passed by the first sale in any month with data.
    await asOwner((db) =>
      db.query(
        `INSERT INTO public.company_settings (org_id, currency, fiscal_year_start, sales_threshold)
         VALUES ($1, 'PKR', 1, 1)
         ON CONFLICT (org_id) DO UPDATE SET sales_threshold = 1`,
        [f.orgId],
      ),
    );

    await createOrder(f.tenant, "2026-06-20");
    await createOrder(f.tenant, "2026-06-21");
    await createOrder(f.tenant, "2026-06-22");

    const june = events(await callTool(f.tenant, "list_recent_events", { limit: 50 })).filter(
      (e) => e.type === "sales.threshold_reached" && e.payload.month === "2026-06",
    );
    expect(june).toHaveLength(1);
    expect(june[0].payload.total).toBeGreaterThanOrEqual(june[0].payload.threshold);
  });
});

describe("delivery", () => {
  it("a redelivered queue message is harmless", async () => {
    const g = await company("Ivy");
    await callTool(g.tenant, "subscribe_to_events", { event_types: ["order.created"] });
    await createOrder(g.tenant, "2026-06-25");
    const [first] = events(await callTool(g.tenant, "list_recent_events", { limit: 1 }));

    // The same message twice, as at-least-once delivery can send it.
    await publishEvent({ orgId: g.orgId, eventId: first.event_id });
    await publishEvent({ orgId: g.orgId, eventId: first.event_id });

    const again = events(await callTool(g.tenant, "list_recent_events", { limit: 50 }));
    const copies = again.filter((e) => e.event_id === first.event_id);
    expect(copies).toHaveLength(1);
  });
});
