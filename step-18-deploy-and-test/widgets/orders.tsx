import type { App } from "@modelcontextprotocol/ext-apps";
import { useState } from "react";
import type { z } from "zod";
import { ListOrdersInput, OrderPage } from "../src/order-schemas";
import { errorMessage, formatCount, formatMoney, mount, readResult } from "./host";

function OrdersTable({ app, firstPage, filters }: {
  app: App;
  firstPage: z.output<typeof OrderPage>;
  filters: z.output<typeof ListOrdersInput> | undefined;
}) {
  const [page, setPage] = useState(firstPage);
  const [number, setNumber] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function next() {
    if (!filters || !page.next_cursor || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await app.callServerTool({
        name: "list_orders",
        arguments: { ...filters, cursor: page.next_cursor },
      });
      setPage(readResult(OrderPage, result));
      setNumber(number + 1);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return <main>
    <header><h1 id="orders-title">Orders</h1><p>Newest first</p></header>
    {page.orders.length ? <div className="table-scroll" role="region" aria-labelledby="orders-title" tabIndex={0}>
      <table>
        <thead><tr><th scope="col">Reference</th><th scope="col">Date</th><th scope="col">Customer</th>
          <th scope="col" className="number">Lines</th><th scope="col" className="number">Total</th></tr></thead>
        <tbody>{page.orders.map((order) => <tr key={order.order_id}>
          <th scope="row">{order.order_ref}</th><td>{order.order_date}</td><td>{order.customer}</td>
          <td className="number">{formatCount(order.lines)}</td><td className="number">{formatMoney(order.total)}</td>
        </tr>)}</tbody>
      </table>
    </div> : <p role="status">No orders match these filters.</p>}
    <footer>
      <span role="status">Page {number} · {page.orders.length} orders</span>
      {filters && page.next_cursor && <button type="button" disabled={busy} onClick={() => void next()}>
        {busy ? "Loading…" : "Next page"}
      </button>}
    </footer>
    {error && <p role="alert">{error}</p>}
  </main>;
}

mount("Stockroom Orders", OrderPage, (app, state, input) => {
  if (!state) return <p role="status">Loading orders…</p>;
  if ("error" in state) return <p role="alert">{state.error}</p>;
  const filters = ListOrdersInput.safeParse(input);
  return <OrdersTable app={app} firstPage={state.data} filters={filters.data} />;
});
