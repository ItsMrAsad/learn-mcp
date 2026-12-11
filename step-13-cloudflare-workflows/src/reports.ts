import type { Client } from "pg";
import { z } from "zod";
import { readMembershipRole, type TenantEnvelope } from "./tenant";

export const SalesYear = z.number().int().min(1900).max(9998);
export const ReportRunId = z.uuid().describe("The run ID returned by start_sales_report");
export const ReportState = z.enum([
  "queued", "reading_sales", "saving_draft", "awaiting_approval", "published", "refused", "expired",
]);

const Revenue = z.object({ label: z.string(), revenue: z.string() });
const RevenueByEntity = Revenue.extend({ id: z.string() });
export const ReportSummary = z.object({
  order_count: z.number().int().nonnegative(),
  total_revenue: z.string(),
  by_month: z.array(Revenue),
  by_product: z.array(RevenueByEntity),
  by_customer: z.array(RevenueByEntity),
});
type ReportSummary = z.infer<typeof ReportSummary>;

export interface ReportRun {
  sales_year: number;
  state: z.infer<typeof ReportState>;
  reason: string | null;
  summary: ReportSummary | null;
}

export async function findReport(db: Client, orgId: string, runId: string, ownerId: string | null) {
  const { rows: [report] } = await db.query<ReportRun>(
    `SELECT sales_year, state, reason, summary FROM reports
      WHERE org_id = $1 AND run_id = $2 AND ($3::text IS NULL OR started_by = $3)`,
    [orgId, runId, ownerId],
  );
  return report;
}

interface SalesLine {
  order_id: string;
  month: string;
  product_id: string;
  product: string;
  customer_id: string;
  customer: string;
  cents: string;
}

type Totals = Map<string, { label: string; cents: bigint }>;

function addRevenue(totals: Totals, id: string, label: string, cents: bigint) {
  totals.set(id, { label, cents: (totals.get(id)?.cents ?? 0n) + cents });
}

function decimal(cents: bigint): string {
  return `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;
}

function ranked(totals: Totals) {
  return Array.from(totals, ([id, value]) => ({ id, ...value }))
    .sort((a, b) => a.cents === b.cents ? a.id.localeCompare(b.id) : a.cents > b.cents ? -1 : 1)
    .map(({ id, label, cents }) => ({ id, label, revenue: decimal(cents) }));
}

export async function summarizeSales(db: Client, orgId: string, year: number): Promise<ReportSummary> {
  const months: Totals = new Map();
  const products: Totals = new Map();
  const customers: Totals = new Map();
  let total = 0n;
  let orderCount = 0;
  let lastOrder: string | undefined;

  // A single cursor keeps the same sales snapshot across all pages.
  await db.query(
    `DECLARE sales_report_lines NO SCROLL CURSOR FOR
       SELECT o.order_id, to_char(o.order_date, 'YYYY-MM') AS month,
              p.product_id, p.name AS product, c.customer_id, c.name AS customer,
              (oi.quantity * oi.unit_price * 100)::numeric(30, 0)::text AS cents
         FROM orders o
         JOIN order_items oi USING (org_id, order_id)
         JOIN products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
         JOIN customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
        WHERE o.org_id = $1 AND o.order_date >= make_date($2, 1, 1)
          AND o.order_date < make_date($2 + 1, 1, 1)
        ORDER BY o.order_id, oi.line_no`,
    [orgId, year],
  );

  while (true) {
    const { rows } = await db.query<SalesLine>("FETCH FORWARD 500 FROM sales_report_lines");
    if (rows.length === 0) break;
    for (const line of rows) {
      const cents = BigInt(line.cents);
      if (line.order_id !== lastOrder) {
        orderCount++;
        lastOrder = line.order_id;
      }
      total += cents;
      addRevenue(months, line.month, line.month, cents);
      addRevenue(products, line.product_id, line.product, cents);
      addRevenue(customers, line.customer_id, line.customer, cents);
    }
  }
  await db.query("CLOSE sales_report_lines");

  return {
    order_count: orderCount,
    total_revenue: decimal(total),
    by_month: Array.from({ length: 12 }, (_, index) => {
      const month = `${year}-${String(index + 1).padStart(2, "0")}`;
      return { label: month, revenue: decimal(months.get(month)?.cents ?? 0n) };
    }),
    by_product: ranked(products),
    by_customer: ranked(customers),
  };
}

export async function publishReport(
  db: Client,
  tenant: TenantEnvelope,
  runId: string,
  approverId: string,
) {
  // Lock the state before checking D1 so a replay cannot change the outcome
  // or leave time for a competing transaction between those checks and UPDATE.
  const { rowCount } = await db.query(
    `SELECT run_id FROM reports
      WHERE org_id = $1 AND run_id = $2 AND started_by = $3 AND state = 'awaiting_approval'
      FOR UPDATE`,
    [tenant.orgId, runId, tenant.userId],
  );
  if (!rowCount) return;

  const [starter, approver] = await Promise.all([
    readMembershipRole(tenant.userId, tenant.orgId),
    readMembershipRole(approverId, tenant.orgId),
  ]);
  let refusal: string | null = null;
  if (!starter) refusal = "The report starter is no longer a company member.";
  else if (approver !== "admin") refusal = "The approver is no longer a company admin.";

  await db.query(
    `UPDATE reports
        SET state = CASE WHEN $3::text IS NULL THEN 'published' ELSE 'refused' END,
            reason = $3,
            approved_by = $4,
            published_at = CASE WHEN $3::text IS NULL THEN now() ELSE NULL END
      WHERE org_id = $1 AND run_id = $2`,
    [tenant.orgId, runId, refusal, approverId],
  );
}
