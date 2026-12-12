# Step 19 notes

**Live `/mcp` URL (production):** https://learn-mcp-step-19.100xfoundershq.workers.dev/mcp

## What I built

- A `show_kpis` tool. It shows the headline numbers (revenue, orders, units, average order) as cards for any date range. It uses the same sales totals as the chart, so the two always agree.
- A small widget library in `widgets/library.tsx`: `KpiRow`, `KpiCard`, `BarChart` and `DataTable`. The sales chart, the orders table, the new KPI page and the report status page all use it, so the figures look the same everywhere.
- The `monthly-sales-review` skill now goes in order: headline cards, then the monthly chart, then the orders table.
- The tool descriptions say which tool to use for what (cards, chart, table, text answer), so the model picks the right widget.
- `evals/dashboard-intents.json`: 20 prompts, two for each of ten intents, with the tools and widgets each one should produce. A test checks them against the server.
- I dropped the staging copy from step 18. Two Hyperdrive configs are enough for this step, and my account only has 10 free ones.

I built this with Claude. Claude ran the commands on my computer, and I read each change before it was made.

## Intent map

| Intent | Example prompt | Tool | Widget |
| --- | --- | --- | --- |
| Headline numbers | How did we do last quarter? | `show_kpis` | KPI cards |
| Trend chart | Show me revenue by month for this year. | `get_sales_summary` (month) | Sales chart |
| Product chart | Show me a chart of which products bring in the most money. | `get_sales_summary` (product) | Sales chart |
| Order table | Show the orders from January to March 2026. | `list_orders` | Orders table |
| Find an order | Find order 1042. | `list_orders` | Orders table |
| Order form | Open the order form so I can fill it in. | `open_order_form` | Order form |
| Report status | Is my 2026 sales report finished yet? | `get_report_status` | Report status |
| Monthly review | Prepare the monthly sales review for November 2026. | `show_kpis`, `get_sales_summary`, `list_orders` | KPI cards, chart, table |
| Ranked answer in text | What are our top 5 products by revenue? | `answer_business_question` | none (text) |
| Facts in text | What does our refund policy say? | `search_sales_policy` | none (text) |

## What I ran

- Typecheck, architecture check and secrets check: all passed.
- `npm test`: 25 test files and 156 tests, all passed, on my computer with a test database.
- Deployed to my third Cloudflare account. The deploy listed every connection the Worker uses. The address asks for a sign-in (a `401` without one), which is expected.
- I asked one question in Claude and one in ChatGPT: a quarterly board update. Claude answered in text, with no picture. ChatGPT showed the headline cards, and every number was zero, because my sign-in company has no sales data. That question was not one of the 20 prompts.

## What I still have to do

- Run the other prompts in Claude and ChatGPT, and write what each one showed.
- If I can, replace `claude.png` with a screenshot that shows two different intents giving two different pictures.
- Commit in GitHub Desktop, tag `step-19-done`, and push.

## Known limits

- My sign-in company has no sales data, so every total is zero. I checked that the tools and pictures work, not that the numbers are right. The demo sales belong to another company, `org_demo`, and I didn't copy them into mine.
- I set the `stockroom_app` database password by hand in Neon. The step's `scripts/app-role.ts` sets the password only for development, so the production step needs a manual reset.
- Hyperdrive: I am at 10 of 10 free connections. Step 20 needs a fourth Cloudflare account or a cleanup. I haven't deleted anything from steps 16 to 18, because they aren't graded yet.
- The eval prompts are run by hand. The automated `npm run evals` script needs an API key, and this step doesn't use it.



## Practice

Practice: (your answers, for example `1 B, 2 C, ...`)
