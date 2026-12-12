import { introspectWorkflowInstance } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import type { Tenant } from "../src/tenant";
import { addMember, asOwner, callTool, isError, seedSales, signUp, tenantFor } from "./helpers";

async function start(starter: Tenant) {
  const response = await callTool(starter, "start_sales_report", { year: 2026 });
  expect(response.result).toHaveProperty("structuredContent.run_id");
  return response.result.structuredContent.run_id as string;
}

it("publishes an approved report from multiple sales pages and hides it from other callers", async () => {
  const admin = await signUp("ReportAdmin");
  const starter = await signUp("ReportStarter");
  const stranger = await signUp("OtherCompany");
  await addMember(admin.orgId, starter.userId, "member");
  await addMember(admin.orgId, stranger.userId, "member");
  await seedSales(admin.orgId);
  await seedSales(stranger.orgId);
  // One order spans a cursor page boundary. It should still count once.
  await asOwner((db) => db.query(
    `INSERT INTO order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
     SELECT oi.org_id, oi.order_id, extra.line_no, oi.product_id, 3, 1.37
       FROM (SELECT oi.* FROM order_items oi JOIN orders o USING (org_id, order_id)
              WHERE oi.org_id = $1 AND o.order_date >= '2026-01-01'
              ORDER BY oi.order_id, oi.line_no LIMIT 1) oi
       CROSS JOIN generate_series(100, 650) AS extra(line_no)`,
    [admin.orgId],
  ));
  const manager = await tenantFor(admin.userId, admin.orgId);
  const member = await tenantFor(starter.userId, admin.orgId);
  const otherCompany = await tenantFor(stranger.userId, stranger.orgId);
  const otherMember = await tenantFor(stranger.userId, admin.orgId);
  const args = { run_id: await start(member) };
  await using run = await introspectWorkflowInstance(env.SALES_REPORTS, args.run_id);
  await run.waitForStepResult({ name: "save report draft" });

  const status = await callTool(member, "get_report_status", args);
  expect(status.result.structuredContent).toMatchObject({ state: "awaiting_approval", report: null });
  expect(isError(await callTool(otherCompany, "get_report_status", args))).toBe(true);
  expect(isError(await callTool(otherCompany, "approve_report", args))).toBe(true);
  expect(isError(await callTool(otherMember, "get_report_status", args))).toBe(true);
  expect(isError(await callTool(member, "approve_report", args))).toBe(true);

  const approval = await callTool(manager, "approve_report", args);
  expect(approval.result.structuredContent).toMatchObject({ approval_sent: true });
  await run.waitForStatus("complete");

  const expected = await asOwner((db) => db.query(
    `SELECT count(DISTINCT order_id)::int AS order_count, sum(quantity * unit_price)::text AS total_revenue
       FROM orders JOIN order_items USING (org_id, order_id)
      WHERE org_id = $1 AND order_date >= '2026-01-01' AND order_date < '2027-01-01'`,
    [admin.orgId],
  ));
  const published = await callTool(member, "get_report_status", args);
  expect(published.result.structuredContent).toMatchObject({ state: "published", report: expected.rows[0] });
  expect(published.result.structuredContent.report.by_month).toHaveLength(12);
  expect(published.result.structuredContent.report.by_product).toHaveLength(5);
  expect(published.result.structuredContent.report.by_customer).toHaveLength(5);
  expect(isError(await callTool(manager, "approve_report", args))).toBe(true);
});

it.each(["demotion", "removal"] as const)("refuses to publish after %s during a retry", async (change) => {
  const owner = await signUp("ReportOwner");
  const admin = await signUp("Approver");
  const starter = await signUp("ReportRequester");
  await addMember(owner.orgId, admin.userId, "admin");
  await addMember(owner.orgId, starter.userId, "member");
  const manager = await tenantFor(admin.userId, owner.orgId);
  const member = await tenantFor(starter.userId, owner.orgId);
  const args = { run_id: await start(member) };
  await using run = await introspectWorkflowInstance(env.SALES_REPORTS, args.run_id);
  // Force the first publish attempt to fail so role changes take effect before
  // the next attempt executes the real database writes.
  await run.modify((m) => m.mockStepError({ name: "publish approved report" }, new Error("Temporary failure"), 1));
  await run.waitForStepResult({ name: "save report draft" });
  expect(isError(await callTool(manager, "approve_report", args))).toBe(false);
  if (change === "demotion") {
    await env.DB.prepare("UPDATE member SET role = 'member' WHERE userId = ? AND organizationId = ?")
      .bind(admin.userId, owner.orgId).run();
  } else {
    await env.DB.prepare("DELETE FROM member WHERE userId = ? AND organizationId = ?")
      .bind(starter.userId, owner.orgId).run();
  }
  await run.waitForStatus("complete");

  const response = await callTool(await tenantFor(owner.userId, owner.orgId), "get_report_status", args);
  expect(response.result.structuredContent).toMatchObject({
    state: "refused",
    report: null,
    reason: change === "demotion"
      ? "The approver is no longer a company admin."
      : "The report starter is no longer a company member.",
  });
  const { rows } = await asOwner((db) => db.query(
    "SELECT published_at FROM reports WHERE org_id = $1 AND run_id = $2",
    [owner.orgId, args.run_id],
  ));
  expect(rows).toEqual([{ published_at: null }]);
});

it("expires a draft when the approval wait times out", async () => {
  const owner = await signUp("ExpiryOwner");
  const admin = await tenantFor(owner.userId, owner.orgId);
  const args = { run_id: await start(admin) };
  await using run = await introspectWorkflowInstance(env.SALES_REPORTS, args.run_id);
  await run.modify((m) => m.forceEventTimeout({ name: "wait for manager approval" }));
  await run.waitForStatus("complete");
  expect((await callTool(admin, "get_report_status", args)).result.structuredContent).toMatchObject({
    state: "expired",
    report: null,
  });
  expect(isError(await callTool(admin, "approve_report", args))).toBe(true);
});
