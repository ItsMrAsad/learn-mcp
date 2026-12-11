import { SalesSummary } from "../src/order-schemas";
import { formatCount, formatMoney, mount } from "./host";

mount("Stockroom Sales", SalesSummary, (_app, state) => {
  if (!state) return <p role="status">Loading sales…</p>;
  if ("error" in state) return <p role="alert">{state.error}</p>;
  const { group_by, rows, totals } = state.data;
  const max = Math.max(1, ...rows.map((row) => row.revenue));

  return <main>
    <header><h1>Sales by {group_by}</h1><p>Revenue for the requested period</p></header>
    {rows.length === 0 ? <p role="status">No sales in this period.</p> : <>
      <dl className="totals">
        <div><dt>Revenue</dt><dd>{formatMoney(totals.revenue)}</dd></div>
        <div><dt>Orders across groups</dt><dd>{formatCount(totals.orders)}</dd></div>
        <div><dt>Units</dt><dd>{formatCount(totals.units)}</dd></div>
      </dl>
      <figure>
        <figcaption>Revenue by {group_by}{rows.length < totals.groups && ` · ${rows.length} of ${totals.groups} groups`}</figcaption>
        <ul className="chart" role="list">{rows.map(({ key, revenue }) =>
          <li key={key}>
            <div><span>{key}</span><strong className="number">{formatMoney(revenue)}</strong></div>
            <div className="track" aria-hidden="true"><span style={{ width: `${revenue / max * 100}%` }} /></div>
          </li>
        )}</ul>
      </figure>
    </>}
  </main>;
});
