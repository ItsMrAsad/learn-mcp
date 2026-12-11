import { env } from "cloudflare:workers";
import type { ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { forTenant } from "./db";
import type { ReportParams } from "./report-workflow";
import { ReportMonths, SalesYear } from "./report-shapes";
import { getTenant, tenantEnvelope } from "./tenant";

export const ReportPeriod = z.object({
  year: SalesYear.describe("Calendar year to start the report on January 1"),
  months: ReportMonths.optional().describe("Number of months from January 1, default 12, maximum 24"),
});

export function reportWorkflow(): Workflow<ReportParams> {
  return env.SALES_REPORTS as Workflow<ReportParams>;
}

export async function startReport(ctx: ServerContext, year: number, months: number, isTask: boolean) {
  const tenant = getTenant(ctx);
  const runId = crypto.randomUUID();
  const { rows: [row] } = await forTenant(ctx, (db) => db.query<{ created_at: Date }>(
    `INSERT INTO reports (org_id, run_id, started_by, sales_year, period_months, is_task)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING created_at`,
    [tenant.orgId, runId, tenant.userId, year, months, isTask],
  ));

  await reportWorkflow().create({ id: runId, params: { tenant: tenantEnvelope(tenant, tenant.requestId), year, months } });
  return { runId, createdAt: row.created_at.toISOString() };
}
