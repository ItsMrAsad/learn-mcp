import { describe, expect, it } from "vitest";
import { callTool, seedSales, signUp, tenantFor } from "./helpers";

// The headline tool (show_kpis) must agree with the sales chart it sits beside,
// and it must answer only for the caller's own company.

describe("headline numbers (show_kpis)", () => {
  it("matches the totals of the monthly sales chart", async () => {
    const owner = await signUp("kpi-owner");
    await seedSales(owner.orgId);
    const tenant = await tenantFor(owner.userId, owner.orgId);

    const kpis = (await callTool(tenant, "show_kpis", {})).result.structuredContent;
    const chart = (await callTool(tenant, "get_sales_summary", { group_by: "month", limit: 24 })).result.structuredContent;
    expect(chart.totals.groups).toBeGreaterThan(1);
    expect(kpis.orders).toBe(chart.totals.orders);
    expect(kpis.units).toBe(chart.totals.units);
    expect(kpis.revenue).toBe(chart.totals.revenue);
    expect(kpis.months).toBe(chart.totals.groups);
    expect(kpis.average_order_value).toBeCloseTo(kpis.revenue / kpis.orders, 2);
  });

  it("limits the numbers to the date range it is given", async () => {
    const owner = await signUp("kpi-range");
    await seedSales(owner.orgId);
    const tenant = await tenantFor(owner.userId, owner.orgId);

    // Use the first month that has sales, so the test does not depend on the seed's dates.
    const chart = (await callTool(tenant, "get_sales_summary", { group_by: "month", limit: 24 })).result.structuredContent;
    const first = chart.rows[0];
    const [year, month] = first.key.split("-").map(Number);
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const range = { date_from: `${first.key}-01`, date_to: `${first.key}-${String(lastDay).padStart(2, "0")}` };

    const kpis = (await callTool(tenant, "show_kpis", range)).result.structuredContent;
    expect(kpis).toMatchObject({ date_from: range.date_from, date_to: range.date_to, months: 1 });
    expect(kpis.orders).toBe(first.orders);
    expect(kpis.revenue).toBe(first.revenue);
  });

  it("shows zero, and no average, for a company with no sales", async () => {
    const empty = await signUp("kpi-empty");
    const tenant = await tenantFor(empty.userId, empty.orgId);

    const reply = await callTool(tenant, "show_kpis", {});
    expect(reply.result.structuredContent).toEqual({
      date_from: null, date_to: null, revenue: 0, orders: 0, units: 0, months: 0, average_order_value: null,
    });
    expect(reply.result.content[0].text).toBe("No sales.");
  });

  it("answers only for the caller's company, even when another company's ID is sent", async () => {
    const owner = await signUp("kpi-owner-two");
    const other = await signUp("kpi-other-two");
    await seedSales(owner.orgId);
    const ownerTenant = await tenantFor(owner.userId, owner.orgId);
    const otherTenant = await tenantFor(other.userId, other.orgId);

    const mine = (await callTool(ownerTenant, "show_kpis", {})).result.structuredContent;
    expect(mine.orders).toBeGreaterThan(0);

    // The other company sees none of the owner's sales, and an ID smuggled into the arguments changes nothing:
    // the company comes from the verified token.
    const theirs = (await callTool(otherTenant, "show_kpis", {})).result.structuredContent;
    expect(theirs.orders).toBe(0);
    const smuggled = (await callTool(otherTenant, "show_kpis", { org_id: owner.orgId })).result.structuredContent;
    expect(smuggled.orders).toBe(0);
    expect(smuggled.revenue).toBe(0);
  });
});
