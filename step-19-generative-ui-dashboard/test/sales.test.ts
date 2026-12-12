import { describe, expect, it } from "vitest";
import { withCompany } from "../src/db";
import { addMember, asOwner, callTool, isError, rpcAs, seedSales, signUp, tenantFor } from "./helpers";

async function companyWithSales() {
  const u = await signUp("Rep");
  await seedSales(u.orgId);
  return { ...u, tenant: await tenantFor(u.userId, u.orgId) };
}

describe("the tools", () => {
  it("lists sales and company tools with the correct read-only annotations", async () => {
    const { tenant } = await companyWithSales();
    const tools = (await rpcAs(tenant, "tools/list", {})).result.tools;
    expect(tools.map((t: any) => t.name).sort()).toEqual([
      "add_policy_document",
      "add_to_draft",
      "answer_business_question",
      "approve_report",
      "bulk_import_orders",
      "clear_draft",
      "compare_designs",
      "create_order",
      "describe_schema",
      "find_products",
      "generate_sales_report",
      "get_company_settings",
      "get_import_status",
      "get_report_status",
      "get_sales_summary",
      "invite_member",
      "list_company_members",
      "list_my_companies",
      "list_orders",
      "list_recent_events",
      "open_order_form",
      "remove_member",
      "search_sales_policy",
      "show_kpis",
      "start_sales_report",
      "submit_draft",
      "subscribe_to_events",
      "update_company_playbook",
      "update_company_settings",
      "view_draft",
    ]);
    const writes = new Set([
      "add_policy_document", "add_to_draft", "approve_report", "bulk_import_orders", "clear_draft", "create_order",
      "generate_sales_report", "invite_member", "remove_member", "start_sales_report", "subscribe_to_events", "submit_draft", "update_company_playbook", "update_company_settings",
    ]);
    for (const t of tools) expect(t.annotations.readOnlyHint).toBe(!writes.has(t.name));
    const create = tools.find((t: any) => t.name === "create_order");
    expect(create.annotations.destructiveHint).toBe(false);
  });
});

describe("describe_schema", () => {
  it("describes the five 3NF tables with the company in every key", async () => {
    const { tenant } = await companyWithSales();
    const tables = (await callTool(tenant, "describe_schema", {})).result.structuredContent.tables;
    expect(tables.map((t: any) => t.table)).toEqual(["categories", "customers", "products", "orders", "order_items"]);
    const items = tables.find((t: any) => t.table === "order_items");
    const pk = items.keys.find((k: any) => k.type === "PRIMARY KEY");
    expect(pk.columns).toBe("org_id, order_id, line_no");
    for (const fk of items.keys.filter((k: any) => k.type === "FOREIGN KEY")) expect(fk.columns).toMatch(/^org_id, /);
  });
});

describe("answer_business_question", () => {
  it.each([
    "monthly_revenue",
    "top_products",
    "top_customers",
    "revenue_by_category",
    "revenue_by_city",
    "average_order_value",
    "repeat_customers",
    "largest_orders",
    "slow_movers",
    "price_changes",
  ])("answers %s from the company's own data", async (question) => {
    const { tenant } = await companyWithSales();
    const body = await callTool(tenant, "answer_business_question", { question, limit: 5 });
    expect(body.result.isError).toBeFalsy();
    expect(body.result.structuredContent.rows.length).toBeGreaterThan(0);
    expect(body.result.structuredContent.rows.length).toBeLessThanOrEqual(5);
  });

  it("gives the same totals as the demo data", async () => {
    const { tenant } = await companyWithSales();
    const months = (await callTool(tenant, "answer_business_question", { question: "monthly_revenue", limit: 24 })).result
      .structuredContent.rows;
    expect(months).toHaveLength(12);
    const orders = months.reduce((sum: number, m: any) => sum + m.orders, 0);
    expect(orders).toBe(129);
  });

  it("refuses a question that isn't on the list, and never takes SQL", async () => {
    const { tenant } = await companyWithSales();
    expect(isError(await callTool(tenant, "answer_business_question", { question: "SELECT * FROM customers" }))).toBe(true);
    expect(isError(await callTool(tenant, "answer_business_question", { question: "top_products", limit: 500 }))).toBe(true);
  });
});

describe("compare_designs", () => {
  it("shows the customer with two cities in the spreadsheet and one in the normalized table", async () => {
    const { tenant } = await companyWithSales();
    const r = (await callTool(tenant, "compare_designs", { comparison: "customer_cities" })).result.structuredContent;
    expect(r.spreadsheet).toEqual([{ customer: "Karachi Foods", cities_in_spreadsheet: ["Karachi", "Karachi (Korangi)"] }]);
    expect(r.normalized).toEqual([{ customer: "Karachi Foods", city: "Karachi (Korangi)" }]);
  });

  it("shows prices that changed, and that order lines keep the price they were sold at", async () => {
    const { tenant } = await companyWithSales();
    const r = (await callTool(tenant, "compare_designs", { comparison: "product_prices" })).result.structuredContent;
    const ice = r.spreadsheet.find((p: any) => p.product === "Ice Pack 1kg");
    expect(ice.prices_in_spreadsheet.map(Number)).toEqual([350, 385]);
  });

  it("shows a simple spreadsheet sum comes out too low because of squeezed cells", async () => {
    const { tenant } = await companyWithSales();
    const r = (await callTool(tenant, "compare_designs", { comparison: "total_revenue" })).result.structuredContent;
    expect(r.spreadsheet.rows_skipped).toBeGreaterThan(0);
    expect(Number(r.spreadsheet.revenue)).toBeLessThan(Number(r.normalized.revenue));
  });
});

describe("tenant isolation", () => {
  it("never shows one company's sales to another", async () => {
    const a = await companyWithSales();
    const b = await signUp("Empty"); // a company with no sales
    const bt = await tenantFor(b.userId, b.orgId);

    const body = await callTool(bt, "answer_business_question", { question: "top_customers" });
    expect(body.result.structuredContent.rows).toEqual([]);
    const cmp = (await callTool(bt, "compare_designs", { comparison: "customer_cities" })).result.structuredContent;
    expect(cmp.spreadsheet).toEqual([]);

    // A has data, B still has none.
    const aRows = (await callTool(a.tenant, "answer_business_question", { question: "top_customers" })).result
      .structuredContent.rows;
    expect(aRows.length).toBeGreaterThan(0);
  });

  it("keeps a member of company A out of company B's sales even if they belong to both", async () => {
    const a = await companyWithSales();
    const b = await signUp("Other");
    await addMember(a.orgId, b.userId, "member");
    // Connected to their own (empty) company, B sees nothing of A's.
    const bInOwn = await tenantFor(b.userId, b.orgId);
    expect((await callTool(bInOwn, "answer_business_question", { question: "top_products" })).result.structuredContent.rows).toEqual([]);
    // Connected to A (where they are a member), they see A's.
    const bInA = await tenantFor(b.userId, a.orgId);
    expect((await callTool(bInA, "answer_business_question", { question: "top_products" })).result.structuredContent.rows.length).toBeGreaterThan(0);
  });

  it("makes it impossible for a row to point at another company's row", async () => {
    const a = await companyWithSales();
    const b = await companyWithSales();
    const customer = await asOwner((db) => db.query(`SELECT customer_id FROM customers WHERE org_id = $1 LIMIT 1`, [b.orgId]));
    await expect(
      withCompany(a.orgId, async (db) => {
        // An order for company A that points at company B's customer.
        await db.query(`INSERT INTO orders (org_id, order_ref, customer_id, order_date) VALUES ($1, 'SO-HACK', $2, current_date)`, [
          a.orgId,
          customer.rows[0].customer_id,
        ]);
      }),
    ).rejects.toThrow(/foreign key/);
  });
});

describe("seeding a company", () => {
  it("is safe to run twice", async () => {
    const { orgId, tenant } = await companyWithSales();
    await seedSales(orgId);
    const months = (await callTool(tenant, "answer_business_question", { question: "monthly_revenue", limit: 24 })).result
      .structuredContent.rows;
    expect(months.reduce((s: number, m: any) => s + m.orders, 0)).toBe(129);
  });
});
