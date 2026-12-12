import { z } from "zod";

export const SalesYear = z.number().int().min(1900).max(9998);
export const ReportMonths = z.number().int().min(1).max(24);
export const ReportRunId = z.uuid().describe("The run ID returned by start_sales_report");
export const ReportState = z.enum([
  "queued", "awaiting_confirmation", "reading_sales", "saving_draft", "awaiting_approval",
  "published", "refused", "expired", "cancelled",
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

export const RunStatus = z.object({
  run_id: ReportRunId,
  year: SalesYear,
  state: ReportState.or(z.literal("failed")),
  reason: z.string().nullable(),
  report: ReportSummary.nullable(),
});
