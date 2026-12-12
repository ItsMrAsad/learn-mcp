import { SalesSummary } from "../src/order-schemas";
import { formatCount, formatMoney, mount } from "./host";
import { BarChart, KpiCard, KpiRow } from "./library";

mount("Stockroom Sales", SalesSummary, (_app, state) => {
  if (!state) return <p role="status">Loading sales…</p>;
  if ("error" in state) return <p role="alert">{state.error}</p>;
  const { group_by, rows, totals } = state.data;
  const partial = rows.length < totals.groups ? ` · ${rows.length} of ${totals.groups} groups` : "";

  return <main>
    <header><h1>Sales by {group_by}</h1><p>Revenue for the requested period</p></header>
    {rows.length === 0 ? <p role="status">No sales in this period.</p> : <>
      <KpiRow>
        <KpiCard label="Revenue" value={formatMoney(totals.revenue)} />
        <KpiCard label="Orders across groups" value={formatCount(totals.orders)} />
        <KpiCard label="Units" value={formatCount(totals.units)} />
      </KpiRow>
      <BarChart
        caption={`Revenue by ${group_by}${partial}`}
        bars={rows.map((row) => ({ label: row.key, value: row.revenue, display: formatMoney(row.revenue) }))}
      />
    </>}
  </main>;
});
