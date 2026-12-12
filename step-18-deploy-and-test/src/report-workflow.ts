import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { z } from "zod";
import { publishReport, summarizeSales } from "./reports";
import { ReportMonths, SalesYear } from "./report-shapes";
import { readMembershipRole, type TenantEnvelope } from "./tenant";
import { resolveRoute, withTenantTransaction } from "./tenant-data";

export const REPORT_APPROVAL = "report-approval";
export const REPORT_CONFIRMATION = "report-confirmation";
export const ReportApproval = z.object({
  orgId: z.string().min(1),
  userId: z.string().min(1),
});
export const ReportConfirmation = ReportApproval.extend({ confirmed: z.boolean() });

export type ReportParams = { tenant: TenantEnvelope; year: number; months: number };
const StepOptions = { retries: { limit: 3, delay: "2 seconds", backoff: "exponential" } } as const;

export class GenerateSalesReport extends WorkflowEntrypoint<Env, ReportParams> {
  async run(event: WorkflowEvent<ReportParams>, step: WorkflowStep) {
    const { tenant, year } = event.payload;
    const months = ReportMonths.parse(event.payload.months ?? 12);
    const runId = event.instanceId;

    const startingState = months > 12 ? "awaiting_confirmation" : "reading_sales";
    const stage = await step.do("check starter membership", StepOptions, async () => {
      const route = await resolveRoute(tenant.orgId);
      return withTenantTransaction(this.env[route.binding], tenant.orgId, async (db) => {
        const role = await readMembershipRole(tenant.userId, tenant.orgId);
        const { rows: [report] } = await db.query<{ state: string }>(
          `UPDATE reports
              SET state = CASE WHEN $4::boolean THEN $6 ELSE 'refused' END,
                  reason = CASE WHEN $4::boolean THEN NULL ELSE 'The report starter is no longer a company member.' END
            WHERE org_id = $1 AND run_id = $2 AND started_by = $3
              AND sales_year = $5 AND period_months = $7 AND state IN ('queued', $6)
            RETURNING state`,
          [tenant.orgId, runId, tenant.userId, Boolean(role), SalesYear.parse(year), startingState, months],
        );
        return report?.state ?? "cancelled";
      });
    });
    if (stage !== "reading_sales" && stage !== "awaiting_confirmation") return;

    if (stage === "awaiting_confirmation") {
      let answer: z.infer<typeof ReportConfirmation> | undefined;
      try {
        const incoming = await step.waitForEvent("wait for report range confirmation", {
          type: REPORT_CONFIRMATION,
          timeout: "24 hours",
        });
        answer = ReportConfirmation.parse(incoming.payload);
      } catch {
        // A missing or invalid answer closes the task without accessing sales.
      }
      const proceed = await step.do("check range confirmation and membership", StepOptions, async () => {
        const route = await resolveRoute(tenant.orgId);
        return withTenantTransaction(this.env[route.binding], tenant.orgId, async (db) => {
          const role = await readMembershipRole(tenant.userId, tenant.orgId);
          const accepted = answer?.orgId === tenant.orgId && answer.userId === tenant.userId && answer.confirmed;
          const reason = !role ? "The report starter is no longer a company member."
            : !accepted ? "The report range was declined or the confirmation window closed." : null;
          const { rows: [report] } = await db.query<{ state: string }>(
            `UPDATE reports
                SET state = CASE WHEN $4::text IS NULL THEN 'reading_sales' ELSE 'cancelled' END, reason = $4
              WHERE org_id = $1 AND run_id = $2 AND started_by = $3 AND state IN ('awaiting_confirmation', 'reading_sales')
              RETURNING state`,
            [tenant.orgId, runId, tenant.userId, reason],
          );
          return report?.state === "reading_sales";
        });
      });
      if (!proceed) return;
    }

    await step.do("read and summarize sales pages", StepOptions, async () => {
      const route = await resolveRoute(tenant.orgId);
      await withTenantTransaction(this.env[route.binding], tenant.orgId, async (db) => {
        const key = [tenant.orgId, runId, tenant.userId];
        const { rowCount } = await db.query(
          `SELECT run_id FROM reports
            WHERE org_id = $1 AND run_id = $2 AND started_by = $3 AND state = 'reading_sales' FOR UPDATE`,
          key,
        );
        if (!rowCount) return;

        const canReadSales = await readMembershipRole(tenant.userId, tenant.orgId);
        const summary = canReadSales ? await summarizeSales(db, tenant.orgId, year, months) : null;
        // Commit the snapshot and its progress together. A retry after COMMIT
        // skips this work and preserves the first successful snapshot.
        const role = summary && await readMembershipRole(tenant.userId, tenant.orgId);
        await db.query(
          `UPDATE reports
              SET state = CASE WHEN $4::boolean THEN 'saving_draft' ELSE 'refused' END,
                  reason = CASE WHEN $4::boolean THEN NULL ELSE 'The report starter is no longer a company member.' END,
                  summary = CASE WHEN $4::boolean THEN $5::jsonb ELSE NULL END
            WHERE org_id = $1 AND run_id = $2 AND started_by = $3`,
          [...key, Boolean(role), JSON.stringify(summary)],
        );
      });
    });

    const ready = await step.do("save report draft", StepOptions, async () => {
      const route = await resolveRoute(tenant.orgId);
      return withTenantTransaction(this.env[route.binding], tenant.orgId, async (db) => {
        const role = await readMembershipRole(tenant.userId, tenant.orgId);
        const { rows: [report] } = await db.query<{ state: string }>(
          `UPDATE reports
              SET state = CASE WHEN $4::boolean THEN 'awaiting_approval' ELSE 'refused' END,
                  reason = CASE WHEN $4::boolean THEN NULL ELSE 'The report starter is no longer a company member.' END
            WHERE org_id = $1 AND run_id = $2 AND started_by = $3
              AND state IN ('saving_draft', 'awaiting_approval')
            RETURNING state`,
          [tenant.orgId, runId, tenant.userId, Boolean(role)],
        );
        return report?.state === "awaiting_approval";
      });
    });
    if (!ready) return;

    let approval: unknown;
    try {
      const received = await step.waitForEvent("wait for manager approval", {
        type: REPORT_APPROVAL,
        timeout: "24 hours",
      });
      approval = received.payload;
    } catch {
      await step.do("close approval wait", StepOptions, async () => {
        const route = await resolveRoute(tenant.orgId);
        await withTenantTransaction(this.env[route.binding], tenant.orgId, async (db) => {
          await db.query(
            `UPDATE reports SET state = 'expired', reason = 'The approval wait ended without an approval. Start a new report.'
              WHERE org_id = $1 AND run_id = $2 AND started_by = $3 AND state = 'awaiting_approval'`,
            [tenant.orgId, runId, tenant.userId],
          );
        });
      });
      return;
    }

    await step.do("publish approved report", StepOptions, async () => {
      const parsed = ReportApproval.safeParse(approval);
      if (!parsed.success || parsed.data.orgId !== tenant.orgId) throw new Error("Invalid report approval.");
      const route = await resolveRoute(tenant.orgId);
      await withTenantTransaction(this.env[route.binding], tenant.orgId, (db) =>
        publishReport(db, tenant, runId, parsed.data.userId),
      );
    });
  }
}
