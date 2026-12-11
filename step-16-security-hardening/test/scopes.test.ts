import { describe, expect, it } from "vitest";
import { ADMIN_SCOPE, READ_SCOPE, TOOL_SCOPES, WRITE_SCOPE } from "../src/scopes";
import { callTool, isError, rpcAs, seedSales, signUp, tenantFor } from "./helpers";

async function companyWithSales() {
  const u = await signUp("Scoped");
  await seedSales(u.orgId);
  return { ...u, tenant: await tenantFor(u.userId, u.orgId) };
}

// Customer 1 and product 1 exist in the seeded sales data.
const ORDER = { customer_id: 1, items: [{ product_id: 1, quantity: 1 }] };

async function firstPageOrderIds(tenant: Awaited<ReturnType<typeof companyWithSales>>["tenant"]) {
  const page = await callTool(tenant, "list_orders", { limit: 50 });
  return (page.result.structuredContent.orders as { order_id: number }[]).map((o) => o.order_id);
}

describe("R3: scopes per tool", () => {
  it("every registered tool has a scope, and every scope entry is a real tool", async () => {
    const { tenant } = await companyWithSales();
    const listed = (await rpcAs(tenant, "tools/list", {})).result.tools.map((t: { name: string }) => t.name).sort();
    expect(Object.keys(TOOL_SCOPES).sort()).toEqual(listed);
  });

  it("refuses a write from a connection that only has read access, and writes nothing", async () => {
    const { tenant } = await companyWithSales();
    const before = await firstPageOrderIds(tenant);
    const refused = await rpcAs(tenant, "tools/call", { name: "create_order", arguments: ORDER }, "create_order", {}, [READ_SCOPE]);
    expect(isError(refused)).toBe(true);
    expect(refused.result.content[0].text).toContain(WRITE_SCOPE);
    expect(await firstPageOrderIds(tenant)).toEqual(before);
  });

  it("refuses a company-management action from a write-only connection", async () => {
    const { tenant } = await companyWithSales();
    const refused = await rpcAs(
      tenant, "tools/call", { name: "update_company_settings", arguments: { currency: "PKR", fiscal_year_start: 1, sales_threshold: 1 } },
      "update_company_settings", {}, [WRITE_SCOPE],
    );
    expect(isError(refused)).toBe(true);
    expect(refused.result.content[0].text).toContain(ADMIN_SCOPE);
  });

  it("lets a connection with the right scope read", async () => {
    const { tenant } = await companyWithSales();
    const ok = await rpcAs(tenant, "tools/call", { name: "list_orders", arguments: { limit: 5 } }, "list_orders", {}, [READ_SCOPE]);
    expect(isError(ok)).toBe(false);
  });

  it("refuses everything from a connection with no scopes at all", async () => {
    const { tenant } = await companyWithSales();
    const refused = await rpcAs(tenant, "tools/call", { name: "list_orders", arguments: { limit: 5 } }, "list_orders", {}, []);
    expect(isError(refused)).toBe(true);
  });
});
