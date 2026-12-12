import type { McpServer } from "@modelcontextprotocol/server";
import { forTenant } from "./db";
import { KpiInput, KpiSummary } from "./order-schemas";
import { salesSummary } from "./orders";
import { getTenant, tenantLogContext } from "./tenant";
import { widgetUris } from "./widget-resources";

// The dashboard's headline tool. It reads the same Neon rows as the sales chart,
// through forTenant, so the company comes from the verified token and the cards
// can never show another company's figures. The widget draws the result as cards.

const SERVICE_ERROR = "The sales database didn't answer just now. Try again in a moment.";
const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

export function registerDashboardTools(server: McpServer) {
  server.registerTool(
    "show_kpis",
    {
      title: "Show headline sales numbers",
      description:
        "Show the company's headline numbers for an optional date range as cards: total revenue, orders, units, the average " +
        "order value and how many months had sales. Use it for 'how did we do...' and 'what were our totals...' questions. " +
        "For a chart, or a breakdown by month, product or customer, use get_sales_summary instead.",
      inputSchema: KpiInput,
      outputSchema: KpiSummary,
      _meta: { ui: { resourceUri: widgetUris.kpis } },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (input, ctx) => {
      const tenant = getTenant(ctx);
      try {
        // Grouping by month counts each order once, because every sale falls in one month.
        // The totals cover every month, so one listed group is enough.
        const summary = await forTenant(ctx, (db) =>
          salesSummary(db, tenant.orgId, { group_by: "month", date_from: input.date_from, date_to: input.date_to, limit: 1 }),
        );
        const t = summary.totals;
        const averageOrder = t.orders > 0 ? Math.round((t.revenue / t.orders) * 100) / 100 : null;
        const kpis = {
          date_from: input.date_from ?? null,
          date_to: input.date_to ?? null,
          revenue: t.revenue,
          orders: t.orders,
          units: t.units,
          months: t.groups,
          average_order_value: averageOrder,
        };

        const period = input.date_from || input.date_to ? ` between ${input.date_from ?? "the first sale"} and ${input.date_to ?? "today"}` : "";
        const text = averageOrder === null
          ? `No sales${period}.`
          : `Revenue ${money(t.revenue)} from ${t.orders} orders and ${t.units} units${period}, across ${t.groups} month(s). ` +
            `Average order ${money(averageOrder)}.`;
        return { content: [{ type: "text" as const, text }], structuredContent: kpis };
      } catch {
        console.error("Could not read sales KPIs", tenantLogContext(tenant));
        return { isError: true, content: [{ type: "text" as const, text: SERVICE_ERROR }] };
      }
    },
  );
}
