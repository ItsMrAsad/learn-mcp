import type { App } from "@modelcontextprotocol/ext-apps";
import { useRef, useState, type FormEvent } from "react";
import type { z } from "zod";
import { CreatedOrder, CreateOrderInput, OrderOptions } from "../src/order-schemas";
import { formatMoney, mount, readResult, toolErrorText } from "./host";

function OrderForm({ app, choices }: { app: App; choices: z.output<typeof OrderOptions> }) {
  const [lines, setLines] = useState([0]);
  const nextLine = useRef(1);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<z.output<typeof CreatedOrder>>();
  const [uncertain, setUncertain] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || created || uncertain) return;
    const form = new FormData(event.currentTarget);
    const input = CreateOrderInput.safeParse({
      customer_id: Number(form.get("customer")),
      order_date: form.get("date") || undefined,
      items: lines.map((key) => ({
        product_id: Number(form.get(`product-${key}`)),
        quantity: Number(form.get(`quantity-${key}`)),
      })),
    });
    if (!input.success) {
      setError(input.error.issues[0]?.message ?? "Check the order details.");
      return;
    }

    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await app.callServerTool({ name: "create_order", arguments: input.data });
      if (result.isError) {
        setError(toolErrorText(result));
        return;
      }
      setCreated(readResult(CreatedOrder, result));
    } catch {
      setUncertain(true);
      setError("Stockroom could not confirm whether the order was saved. Check your recent orders before trying again.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  if (created) {
    return <main><header><h1>Order saved</h1></header>
      <p role="status">{created.order_ref} for {created.customer} · Total {formatMoney(created.total)}</p>
      <button type="button" onClick={() => { setCreated(undefined); setLines([nextLine.current++]); }}>
        Start another order
      </button>
    </main>;
  }

  return <main>
    <header><h1 id="form-title">New order</h1><p>Choose a customer and add product lines.</p></header>
    <form aria-labelledby="form-title" onSubmit={(event) => void submit(event)}>
      <fieldset className="fields" disabled={busy || uncertain}>
        <div className="form-row">
          <label>Customer<select name="customer" required defaultValue="">
            <option value="" disabled>Choose a customer</option>
            {choices.customers.map(({ id, name }) => <option key={id} value={id}>{name} (#{id})</option>)}
          </select></label>
          <label>Order date (optional)<input name="date" type="date" /></label>
        </div>
        {lines.map((key, index) => <fieldset className="line" key={key}>
          <legend>Line {index + 1}</legend>
          <div className="form-row product-row">
            <label>Product<select name={`product-${key}`} required defaultValue="">
              <option value="" disabled>Choose a product</option>
              {choices.products.map(({ id, name, price }) => <option key={id} value={id}>{name} · {formatMoney(price)}</option>)}
            </select></label>
            <label>Quantity<input name={`quantity-${key}`} type="number" required min="1" max="10000" defaultValue="1" /></label>
            {lines.length > 1 && <button type="button" aria-label={`Remove line ${index + 1}`}
              onClick={() => setLines(lines.filter((line) => line !== key))}>Remove</button>}
          </div>
        </fieldset>)}
        <footer>
          <button type="button" disabled={lines.length === 20} onClick={() => setLines([...lines, nextLine.current++])}>
            Add line
          </button>
          <button className="primary" type="submit">{busy ? "Saving…" : "Create order"}</button>
        </footer>
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </form>
  </main>;
}

mount("Stockroom Order Form", OrderOptions, (app, state) => {
  if (!state) return <p role="status">Loading the order form…</p>;
  if ("error" in state) return <p role="alert">{state.error}</p>;
  if (!state.data.customers.length || !state.data.products.length) {
    return <p role="status">Add a customer and a product to your company to start an order.</p>;
  }
  return <OrderForm app={app} choices={state.data} />;
});
