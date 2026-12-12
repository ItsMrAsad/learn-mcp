import { KpiSummary } from "../src/order-schemas";
import { formatCount, formatMoney, mount } from "./host";
import { KpiCard, KpiRow } from "./library";

// The period in words, for the header. A missing date means "no limit on that side".
function describePeriod(from: string | null, to: string | null): string {
  if (from && to) return `${from} to ${to}`;
  if (from) return `From ${from}`;
  if (to) return `Up to ${to}`;
  return "All sales";
}

mount("Stockroom KPIs", KpiSummary, (_app, state) => {
  if (!state) return <p role="status">Loading the headline numbers…</p>;
  if ("error" in state) return <p role="alert">{state.error}</p>;
  const k = state.data;

  return <main>
    <header><h1>Headline numbers</h1><p>{describePeriod(k.date_from, k.date_to)}</p></header>
    {k.orders === 0 ? <p role="status">No sales in this period.</p> : <KpiRow>
      <KpiCard label="Revenue" value={formatMoney(k.revenue)} />
      <KpiCard label="Orders" value={formatCount(k.orders)} />
      <KpiCard label="Units" value={formatCount(k.units)} />
      <KpiCard
        label="Average order"
        value={k.average_order_value === null ? "None" : formatMoney(k.average_order_value)}
        hint={`Across ${k.months} month${k.months === 1 ? "" : "s"} with sales`}
      />
    </KpiRow>}
  </main>;
});
