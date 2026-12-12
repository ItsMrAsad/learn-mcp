import { confirmGate } from "./confirm";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { forTenant } from "./db";
import {
  REPORT_APPROVAL, ReportApproval,
} from "./report-workflow";
import { reportWorkflow, startReport } from "./report-runs";
import { findReport, reportPreview } from "./reports";
import { ReportRunId, RunStatus, SalesYear } from "./report-shapes";
import { getTenant, tenantLogContext } from "./tenant";
import { widgetUris } from "./widget-resources";

const RunInput = z.object({ run_id: ReportRunId });
const NOT_FOUND = "No report with that run ID is available to you. Check the ID or ask the report owner.";
const SERVICE_ERROR = "The report service didn't answer. Try again in a moment.";

function errorResult(text: string) {
  return { isError: true, content: [{ type: "text" as const, text }] };
}

function result<T extends Record<string, unknown>>(data: T, text: string) {
  return { content: [{ type: "text" as const, text }], structuredContent: data };
}

export function registerReportTools(server: McpServer) {
  server.registerTool(
    "start_sales_report",
    {
      title: "Start a year-end sales report",
      description: "Start generating a sales report for one calendar year in your company. Returns a run ID immediately. Use get_report_status with that ID. A company admin must approve before publication.",
      inputSchema: z.object({ year: SalesYear.describe("The four-digit calendar year to report on") }),
      outputSchema: z.object({ run_id: ReportRunId }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ year }, ctx) => {
      const tenant = getTenant(ctx);
      try {
        const { runId } = await startReport(ctx, year, 12, false);
        return result({ run_id: runId }, `Started the ${year} sales report. Check get_report_status with run ID ${runId}.`);
      } catch {
        console.error("Could not register sales report", tenantLogContext(tenant));
        return errorResult(SERVICE_ERROR);
      }
    },
  );

  server.registerTool(
    "get_report_status",
    {
      title: "Check a sales report",
      description: "Check the current stage of a sales report and see any failure reason. Returns monthly totals and the top five products and customers after publication. Available to the starter and company admins.",
      inputSchema: RunInput,
      outputSchema: RunStatus,
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: { resourceUri: widgetUris.task } },
    },
    async ({ run_id }, ctx) => {
      const tenant = getTenant(ctx);
      try {
        const row = await forTenant(ctx, (db) =>
          findReport(db, tenant.orgId, run_id, tenant.role === "admin" ? null : tenant.userId),
        );
        if (!row) return errorResult(NOT_FOUND);

        let state: z.infer<typeof RunStatus>["state"] = row.state;
        let reason = row.reason;
        if (state !== "published" && state !== "refused" && state !== "expired" && state !== "cancelled") {
          const instance = await reportWorkflow().get(run_id);
          const status = await instance.status();
          if (status.status === "errored" || status.status === "terminated" || status.status === "unknown") {
            reason = `The Workflow is ${status.status}. Start a new report if this run cannot resume.`;
            state = "failed";
          }
        }
        const report = row.state === "published" && row.summary
          ? reportPreview(row.summary)
          : null;
        const detail = report
          ? ` ${report.order_count} order(s), total revenue ${report.total_revenue}.`
          : reason
            ? ` ${reason}`
            : state === "awaiting_approval" ? " A company admin can approve it with approve_report." : "";
        return result({ run_id, year: row.sales_year, state, reason, report }, `Sales report for ${row.sales_year} is ${state.replaceAll("_", " ")}.${detail}`);
      } catch {
        console.error("Could not read sales report status", tenantLogContext(tenant));
        return errorResult(SERVICE_ERROR);
      }
    },
  );

  server.registerTool(
    "approve_report",
    {
      title: "Approve a sales report for publication",
      description: "Send an approval for a report awaiting approval in your company. Only company admins can approve. Call only when the admin explicitly approves this run. Publication happens in the background; use get_report_status to confirm the outcome.",
      inputSchema: RunInput,
      outputSchema: z.object({ run_id: ReportRunId, approval_sent: z.literal(true) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ run_id }, ctx) => {
      const tenant = getTenant(ctx);
      if (tenant.role !== "admin") return errorResult("Only a company admin can approve a sales report.");
      const gate = await confirmGate(ctx, { tool: "approve_report", args: { run_id }, message: "Approve the sales report for run " + run_id + "? Once approved, it is final.", typeToConfirm: "APPROVE" });
      if (!gate.ok) return gate.result;
      try {
        const row = await forTenant(ctx, (db) => findReport(db, tenant.orgId, run_id, null));
        if (!row) return errorResult(NOT_FOUND);
        if (row.state !== "awaiting_approval") {
          return errorResult("This report is not awaiting approval. Use get_report_status to check its current stage.");
        }
        const instance = await reportWorkflow().get(run_id);
        await instance.sendEvent({
          type: REPORT_APPROVAL,
          payload: ReportApproval.parse({ orgId: tenant.orgId, userId: tenant.userId }),
        });
        return result({ run_id, approval_sent: true }, `Approval sent for run ${run_id}. Check get_report_status for the publication outcome.`);
      } catch {
        console.error("Could not send sales report approval", tenantLogContext(tenant));
        return errorResult("Could not send approval. Check get_report_status before trying again.");
      }
    },
  );
}
