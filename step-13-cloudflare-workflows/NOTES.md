Live MCP URL: https://learn-mcp-step-13.asadurrehmanhq.workers.dev/mcp

# Step 13: Durable Jobs with Cloudflare Workflows

## What I built

I added a year-end sales report to Stockroom. `start_sales_report` gives me a run ID right away, so I can check the job with `get_report_status` while it runs. The Workflow reads the company's Neon orders in pages, totals sales by month, product, and customer, and saves a draft in Neon. The status tool returns the monthly totals and the top five products and customers after publication.

The Workflow waits up to 24 hours for a company admin to use `approve_report`. Before publishing, it checks that the approver is still an admin and that the person who started the report still belongs to the company. If either check fails, it refuses publication and gives a reason. A run is visible to its starter and the admins of that company.

I used separate Step 13 Neon branches for shared and enterprise data, and deployed the report Workflow on the same Cloudflare Worker as the MCP server. The report is saved under its company and run ID, so retrying a step keeps one report for that run.

## What I tested

- **Claude:** I started a 2026 report, checked that it was awaiting approval, approved it, and saw it reach `published`. The selected company returned 0 orders and 0.00 revenue.
- **ChatGPT:** I ran the same flow. The final status was `published` with no errors shown in the execution details.
- **Automated tests:** The suite passed 99 tests. The report tests covered multi-page totals, cross-company access, approval timeout, and refusal if the admin was demoted or the starter was removed before publication. The focused tests passed again after the final Workflow change.

## Problems I faced

PowerShell passed invalid JSON to the Cloudflare CLI when I tried to create the Hyperdrive connections. Passing the request through Node fixed the JSON quoting. The first deploy also needed a sign-in secret, so I used a locally generated secret for that deploy.

## Screenshots

![Claude starts the report and checks that it is awaiting approval](claude-start.png)
![Claude confirms the report was approved and published](claude.png)
![ChatGPT starts the report and checks that it is awaiting approval](chatgpt-start.png)
![ChatGPT confirms the report was approved and published](chatgpt.png)

## Reflection

- I learned how a Workflow can save its progress and wait for an approval while the MCP tool returns a run ID right away.
- The hardest part was getting the new Worker connected to both Neon branches. I got past the PowerShell JSON error by passing the request through Node, then checked the whole flow in both clients.
- Next I want to learn how MCP Tasks can expose this same job to clients using the standard task lifecycle.
