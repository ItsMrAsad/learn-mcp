Live MCP URL: https://learn-mcp-step-09.iammrqureshi.workers.dev/mcp

# Step 09 · Stockroom widgets

`list_orders` opens the orders table, `get_sales_summary` opens the sales chart, and `open_order_form` opens the order form. The table asks the host for the next page using the original filters. The form sends `create_order` through the host when the user submits it. Opening the form reads a bounded list of customers and products from the signed-in company.

The three React widgets are built as self-contained HTML resources. The host passes the tool results and theme through the MCP Apps bridge. The tools still return a text summary. Each tool request resolves the signed-in company, and the database checks that company's scope in the transaction.

## Run locally

From this folder run `npm install`, `npm run typecheck`, `npm test`, and `npm run build`. The test suite starts its own shared and dedicated Postgres databases and applies both D1 auth migrations. `npm run build:widgets` builds the three HTML bundles on its own.

Local checks passed for all 76 tests, the widget and Worker builds, and both D1 auth migrations. A local request to `http://localhost:8787/mcp` returned the expected OAuth challenge (401), and protected-resource discovery returned 200. The offline Step 08 retrieval set still returned 10 of 10 expected passages in the top three and 2 of 2 correct abstentions at threshold 0.55.

## Live setup

Step 09 has its own Cloudflare D1 and KV resources. Both D1 auth migrations ran. The two Step 09 Neon branches were created from their corresponding Step 08 branches, and the widget tenant-route migration ran on both. Both branches still have pgvector, forced row-level security on orders and policy passages, and a restricted connector role.

Both Hyperdrive configs point to their corresponding Step 09 Neon branches, use the restricted `stockroom_app` role, and have query caching disabled. Worker version `01f2b10d-b309-42ae-bc74-4e3f45e89695` is deployed. An unsigned MCP request returned an OAuth challenge (401), and both discovery documents and the sign-in page returned 200.

Connect the Step 09 URL in Claude and ChatGPT. Step 09 has a fresh sign-in database. The registered demo accounts are Anas for Shared (Claude) and Asad Ur Rehman for Enterprise (ChatGPT). Each company has 129 demo orders, 12 customers, 12 embedded products, and five policy passages. A read-only check as `stockroom_app` verified both routes and returned zero orders from other companies in either company context.

## Verify in Claude and ChatGPT

1. Ask **“Use Stockroom to show my latest 10 orders as a table.”** Click **Next page**. Check that the references change and the page number increases. Try a date range with no orders and check the empty message.
2. Ask **“Use Stockroom to chart my sales by month.”** Check that month labels, revenue amounts, and totals are readable. Switch the client's theme if available and check the labels again.
3. Ask **“Open the Stockroom order form so I can enter a demo order.”** Select a customer and a product, enter quantity 1, then click **Create order**. Note the returned reference, such as `WEB-123`. Ask Stockroom to look up the number after `WEB-` **as the order ID** and check that the reference, customer, and total match. Before creating the order in the other client, look up that ID there and check that the first company's order is absent.

## Client screenshots

| Client | Orders table | Monthly sales chart | Order form |
| --- | --- | --- | --- |
| Claude | [claude.png](claude.png) | [claude-chart.png](claude-chart.png) | [Order saved](claude-order.png) |
| ChatGPT | [chatgpt.png](chatgpt.png) | [chatgpt-chart.png](chatgpt-chart.png) | [Form opened](chatgpt-order.png) |

I saw the orders table and monthly sales chart render in both clients. Each chart showed 129 demo orders. I submitted an order through Claude's widget and it showed **Order saved** for `WEB-1033`, Faisal Clinics, total 3,520.00. A read-only check with the restricted connector role found that exact order in Shared and returned zero rows in Enterprise.

In ChatGPT, I opened the form with 12 customers and 12 products. The screenshot shows a lookup for the example ID `123` and the form awaiting submission. The live client checks still to confirm are pagination in both clients, a ChatGPT lookup for the actual order ID `1033`, and a successful ChatGPT form submission.

## Reflection

- **What I learned** I saw the same Stockroom server display an orders table and a sales chart in Claude and ChatGPT. I could also save an order right inside Claude's chat.
- **What was hard and how I got past it** It was easy to mix up the example order ID and the ID the form actually returned. I now know to take the ID from the widget's saved reference. For `WEB-1033`, that's `1033`.
- **What I’ll learn next on my own** In Step 10 I want to learn how the same server can provide shared instructions while keeping company-specific skills visible only to that company.
