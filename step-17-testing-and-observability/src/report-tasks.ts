import { env } from "cloudflare:workers";
import {
  MissingRequiredClientCapabilityError, ProtocolError, ProtocolErrorCode,
  type CallToolResult, type ClientCapabilities, type McpServer, type ServerContext,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import { forTenant } from "./db";
import { REPORT_APPROVAL, REPORT_CONFIRMATION } from "./report-workflow";
import { ReportPeriod, reportWorkflow, startReport } from "./report-runs";
import { findReport, reportPreview, type ReportRun } from "./reports";
import { ReportRunId, RunStatus } from "./report-shapes";
import { getTenant, readMembershipRole, type Tenant } from "./tenant";
import { resolveRoute, withTenantTransaction } from "./tenant-data";
import { widgetUris } from "./widget-resources";

const TASKS = "io.modelcontextprotocol/tasks";
const TASK_CAPABILITY = { extensions: { [TASKS]: {} } };
const RANGE = "report-range";
const PUBLISH = "publish-report";
const ACTIVE = ["queued", "awaiting_confirmation", "reading_sales", "saving_draft", "awaiting_approval"];
const REMOVED = "The report starter is no longer a company member.";

const TaskId = z.object({ taskId: ReportRunId });
const Answer = z.discriminatedUnion("action", [
  z.object({ action: z.literal("accept"), content: z.object({ confirm: z.boolean() }) }),
  z.object({ action: z.enum(["decline", "cancel"]) }),
]);
const TaskHandle = z.object({
  resultType: z.literal("task"),
  taskId: ReportRunId,
  status: z.literal("working"),
  statusMessage: z.string(),
  createdAt: z.iso.datetime(),
  lastUpdatedAt: z.iso.datetime(),
  ttlMs: z.null(),
  pollIntervalMs: z.number().int().positive(),
});
const RemovedStarter = z.object({ orgId: z.string().min(1), userId: z.string().min(1) });
type Actor = Pick<Tenant, "orgId" | "userId">;

function supportsForm(capabilities: ClientCapabilities | undefined): boolean {
  const elicitation = capabilities?.elicitation;
  return Boolean(elicitation && (elicitation.form || !elicitation.url));
}

function requireTasks(capabilities: ClientCapabilities | undefined) {
  if (!capabilities?.extensions?.[TASKS]) {
    throw new MissingRequiredClientCapabilityError({ requiredCapabilities: TASK_CAPABILITY });
  }
}

function notFound(): never {
  throw new ProtocolError(ProtocolErrorCode.InvalidParams, "No task with that ID is available.");
}

function taskMetadata(taskId: string, createdAt: Date | string, lastUpdatedAt = createdAt) {
  return {
    taskId, createdAt: new Date(createdAt).toISOString(),
    lastUpdatedAt: new Date(lastUpdatedAt).toISOString(), ttlMs: null, pollIntervalMs: 3000,
  };
}

function confirmation(message: string) {
  return {
    method: "elicitation/create",
    params: {
      mode: "form", message,
      requestedSchema: {
        type: "object",
        properties: { confirm: { type: "boolean", title: "Confirm" } },
        required: ["confirm"],
      },
    },
  };
}

async function ownTask(ctx: ServerContext, taskId: string) {
  const tenant = getTenant(ctx);
  const row = await forTenant(ctx, (db) => findReport(db, tenant.orgId, taskId, tenant.userId));
  if (!row?.is_task) notFound();
  return row;
}

async function cancelRun(actor: Actor, taskId: string, reason: string, onlyWaiting = false) {
  const route = await resolveRoute(actor.orgId);
  const cancel = await withTenantTransaction(
    env[route.binding], actor.orgId, async (db) => {
      const { rows: [row] } = await db.query<{ state: string }>(
        `SELECT state FROM reports WHERE org_id = $1 AND run_id = $2 AND started_by = $3 AND is_task FOR UPDATE`,
        [actor.orgId, taskId, actor.userId],
      );
      if (!row) notFound();
      if (row.state === "cancelled") return true;
      if (!ACTIVE.includes(row.state) || (onlyWaiting && row.state !== "awaiting_confirmation")) return false;
      await db.query(
        "UPDATE reports SET state = 'cancelled', reason = $3 WHERE org_id = $1 AND run_id = $2",
        [actor.orgId, taskId, reason],
      );
      return true;
    },
  );
  if (!cancel) return;
  // The database transition wins races with publication. Termination stops
  // remaining work, and a repeated cancel can retry if Cloudflare was offline.
  const instance = await reportWorkflow().get(taskId);
  const status = await instance.status();
  if (["complete", "terminated", "errored", "unknown"].includes(status.status)) return;
  try {
    await instance.terminate();
  } catch {
    const updated = await instance.status();
    if (!["complete", "terminated", "errored"].includes(updated.status)) {
      throw new ProtocolError(ProtocolErrorCode.InternalError, "Could not confirm Workflow termination. Retry cancellation.");
    }
  }
}

async function describeTask(row: ReportRun, taskId: string, canUseForm: boolean, ctx: ServerContext): Promise<Record<string, unknown>> {
  const task = taskMetadata(taskId, row.created_at, row.updated_at);
  if (row.state === "published" && row.summary) {
    return {
      ...task, status: "completed", statusMessage: "The sales report is published.",
      result: {
        content: [{ type: "text", text: `Published ${row.period_months} months from January ${row.sales_year}. ${row.summary.order_count} order(s), total revenue ${row.summary.total_revenue}.` }],
        structuredContent: RunStatus.parse({
          run_id: taskId, year: row.sales_year, state: "published", reason: null,
          report: reportPreview(row.summary),
        }),
      },
    };
  }
  if (["cancelled", "refused", "expired"].includes(row.state)) {
    return { ...task, status: "cancelled", statusMessage: row.reason ?? "The report was cancelled." };
  }

  const instance = await reportWorkflow().get(taskId);
  const { status } = await instance.status();
  if (status === "complete" || status === "terminated") {
    const latest = await ownTask(ctx, taskId);
    if (latest.state !== row.state) return describeTask(latest, taskId, canUseForm, ctx);
    if (status === "terminated") return { ...task, status: "cancelled", statusMessage: "The Workflow was terminated." };
  }
  if (["errored", "unknown", "complete"].includes(status)) {
    const message = "The Workflow ended without publishing the report.";
    return { ...task, status: "failed", statusMessage: message, error: { code: -32603, message } };
  }
  if (row.state === "awaiting_confirmation") {
    if (!canUseForm) throw new MissingRequiredClientCapabilityError({ requiredCapabilities: { elicitation: { form: {} } } });
    return {
      ...task, status: "input_required", statusMessage: "The report range needs confirmation.",
      inputRequests: { [RANGE]: confirmation(`Generate a ${row.period_months}-month report starting January ${row.sales_year}?`) },
    };
  }
  if (row.state === "awaiting_approval" && getTenant(ctx).role === "admin" && canUseForm) {
    return {
      ...task, status: "input_required", statusMessage: "The report needs admin approval.",
      inputRequests: { [PUBLISH]: confirmation("Approve and publish this sales report for your company?") },
    };
  }
  const messages = {
    queued: "The report is queued.",
    reading_sales: "Reading sales and computing totals.",
    saving_draft: "Saving the report draft.",
    awaiting_approval: "Waiting for a company admin. An admin can use approve_report with this task ID.",
  };
  return { ...task, status: "working", statusMessage: messages[row.state as keyof typeof messages] };
}

export function registerReportTasks(server: McpServer) {
  const protocol = server.server;
  protocol.registerCapabilities(TASK_CAPABILITY);
  const capabilities = () => protocol.getClientCapabilities();

  server.registerTool("generate_sales_report", {
    title: "Generate a sales report task",
    description: "Start a sales report tracked with MCP Tasks. Reports longer than 12 months require form confirmation. Use start_sales_report for a calendar-year report on clients without Tasks support.",
    inputSchema: ReportPeriod,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    _meta: { ui: { resourceUri: widgetUris.task } },
  }, async ({ year, months = 12 }, ctx) => {
    if (!capabilities()?.extensions?.[TASKS] || (months > 12 && !supportsForm(capabilities()))) {
      return { isError: true, content: [{ type: "text" as const, text: "This report needs MCP Tasks and, for reports longer than 12 months, form elicitation. Use start_sales_report for a calendar-year report." }] };
    }
    const started = await startReport(ctx, year, months, true);
    const handle = TaskHandle.parse({
      ...taskMetadata(started.runId, started.createdAt),
      resultType: "task", status: "working", statusMessage: "The sales report is queued.",
    });
    // SDK v2 validates regular tool results but leaves extension result
    // discriminators open on the wire. TaskHandle validates the actual payload.
    return handle as unknown as CallToolResult;
  });

  protocol.setRequestHandler("tasks/get", { params: TaskId }, async ({ taskId }, ctx) => {
    requireTasks(capabilities());
    const row = await ownTask(ctx, taskId);
    return describeTask(row, taskId, supportsForm(capabilities()), ctx);
  });

  protocol.setRequestHandler("tasks/cancel", { params: TaskId }, async ({ taskId }, ctx) => {
    requireTasks(capabilities());
    await cancelRun(getTenant(ctx), taskId, "Cancelled by the report starter.");
    return {};
  });

  protocol.setRequestHandler("tasks/update", { params: TaskId }, async ({ taskId }, ctx) => {
    requireTasks(capabilities());
    const removed = RemovedStarter.safeParse(ctx.http?.authInfo?.extra?.removedTaskStarter);
    if (removed.success) {
      await cancelRun(removed.data, taskId, REMOVED, true);
      return {};
    }
    const row = await ownTask(ctx, taskId);
    const actor = getTenant(ctx);
    const role = await readMembershipRole(actor.userId, actor.orgId);
    if (!role) {
      await cancelRun(actor, taskId, REMOVED, true);
      return {};
    }

    const key = row.state === "awaiting_confirmation" ? RANGE
      : row.state === "awaiting_approval" && role === "admin" ? PUBLISH : undefined;
    // SDK v2 lifts the extension's inputResponses from params into the request context.
    const inputResponses = ctx.mcpReq.inputResponses ?? {};
    if (!key || !(key in inputResponses)) return {};
    if (!supportsForm(capabilities())) {
      throw new MissingRequiredClientCapabilityError({ requiredCapabilities: { elicitation: { form: {} } } });
    }
    const parsed = Answer.safeParse(inputResponses[key]);
    if (!parsed.success) throw new ProtocolError(ProtocolErrorCode.InvalidParams, "Expected an elicitation answer with a confirmation choice.");
    const accepted = parsed.data.action === "accept" && parsed.data.content.confirm;
    const instance = await reportWorkflow().get(taskId);
    if (key === RANGE) {
      await instance.sendEvent({
        type: REPORT_CONFIRMATION,
        payload: { orgId: actor.orgId, userId: actor.userId, confirmed: accepted },
      });
    } else if (accepted) {
      await instance.sendEvent({ type: REPORT_APPROVAL, payload: { orgId: actor.orgId, userId: actor.userId } });
    } else {
      await cancelRun(actor, taskId, "The report starter declined publication.");
    }
    return {};
  });
}
