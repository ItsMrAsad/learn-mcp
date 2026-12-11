import { introspectWorkflowInstance } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import type { Tenant } from "../src/tenant";
import { addMember, rpcAs, seedSales, signUp, tenantFor } from "./helpers";

const capabilities = {
  extensions: { "io.modelcontextprotocol/tasks": {} },
  elicitation: { form: {} },
};

async function start(tenant: Tenant, months: number) {
  const name = "generate_sales_report";
  const response = await rpcAs(tenant, "tools/call", {
    name, arguments: { year: 2025, months },
  }, name, capabilities);
  expect(response.result).toMatchObject({ resultType: "task", status: "working" });
  expect(response.result).not.toHaveProperty("structuredContent");
  return response.result.taskId as string;
}

function task(tenant: Tenant, method: string, taskId: string, inputResponses?: Record<string, unknown>) {
  return rpcAs(tenant, method, { taskId, ...(inputResponses && { inputResponses }) }, taskId, capabilities);
}

async function status(tenant: Tenant, taskId: string) {
  return (await task(tenant, "tasks/get", taskId)).result;
}

const yes = { action: "accept", content: { confirm: true } };

it("advertises Tasks and returns the completed report after two native form responses", async () => {
  const person = await signUp("TaskAdmin");
  const admin = await tenantFor(person.userId, person.orgId);
  await seedSales(person.orgId);
  const discovery = await rpcAs(admin, "server/discover", {});
  expect(discovery.result.capabilities.extensions).toHaveProperty(["io.modelcontextprotocol/tasks"]);

  const id = await start(admin, 18);
  await using run = await introspectWorkflowInstance(env.SALES_REPORTS, id);
  await run.waitForStepResult({ name: "check starter membership" });
  expect(await status(admin, id)).toMatchObject({
    taskId: id, status: "input_required",
    inputRequests: { "report-range": { method: "elicitation/create", params: { mode: "form", message: expect.stringContaining("18-month") } } },
  });
  expect((await task(admin, "tasks/update", id, { "report-range": yes })).result).toMatchObject({ resultType: "complete" });
  await run.waitForStepResult({ name: "save report draft" });
  expect(await status(admin, id)).toMatchObject({ status: "input_required", inputRequests: { "publish-report": { method: "elicitation/create" } } });
  expect((await task(admin, "tasks/update", id, { "publish-report": yes })).result).toMatchObject({ resultType: "complete" });
  await run.waitForStatus("complete");
  const completed = await status(admin, id);
  expect(completed).toMatchObject({ status: "completed", result: { structuredContent: { run_id: id } } });
  expect(completed.result.structuredContent.report.order_count).toBeGreaterThan(0);
  expect(completed.result.structuredContent.report.by_month).toHaveLength(18);
});

it("hides tasks from other companies and colleagues, and terminates the owner's cancelled Workflow", async () => {
  const owner = await signUp("TaskOwner");
  const outsider = await signUp("TaskOutsider");
  await addMember(owner.orgId, outsider.userId, "member");
  const starter = await tenantFor(owner.userId, owner.orgId);
  const id = await start(starter, 18);
  await using run = await introspectWorkflowInstance(env.SALES_REPORTS, id);
  await run.waitForStepResult({ name: "check starter membership" });
  for (const caller of [await tenantFor(outsider.userId, outsider.orgId), await tenantFor(outsider.userId, owner.orgId)]) {
    for (const method of ["tasks/get", "tasks/cancel", "tasks/update"]) {
      const response = await task(caller, method, id, method === "tasks/update" ? { "report-range": yes } : undefined);
      expect(response.error).toMatchObject({ code: -32602, message: "No task with that ID is available." });
    }
  }
  const noCapability = await rpcAs(starter, "tasks/get", { taskId: id }, id);
  expect(noCapability.error).toMatchObject({ code: -32021 });
  expect((await task(starter, "tasks/cancel", id)).result).toMatchObject({ resultType: "complete" });
  expect(await status(starter, id)).toMatchObject({ status: "cancelled" });
  await run.waitForStatus("terminated");
});

it("cancels a waiting task when its starter loses membership before responding", async () => {
  const admin = await signUp("TaskCompany");
  const person = await signUp("RemovedStarter");
  await addMember(admin.orgId, person.userId, "member");
  const member = await tenantFor(person.userId, admin.orgId);
  const id = await start(member, 18);
  await using run = await introspectWorkflowInstance(env.SALES_REPORTS, id);
  await run.waitForStepResult({ name: "check starter membership" });
  expect(await status(member, id)).toMatchObject({ status: "input_required" });
  await env.DB.prepare("DELETE FROM member WHERE userId = ? AND organizationId = ?")
    .bind(person.userId, admin.orgId).run();
  // Simulate removal after the token and its tenant context were checked.
  expect((await task(member, "tasks/update", id, { "report-range": yes })).result).toMatchObject({ resultType: "complete" });
  await run.waitForStatus("terminated");
  const owner = await tenantFor(admin.userId, admin.orgId);
  const fallback = await rpcAs(owner, "tools/call", { name: "get_report_status", arguments: { run_id: id } }, "get_report_status");
  expect(fallback.result.structuredContent).toMatchObject({
    state: "cancelled", report: null, reason: "The report starter is no longer a company member.",
  });
});
