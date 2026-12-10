# Step 12: Background Work with Queues

Live MCP URL: https://learn-mcp-step-12.asadurrehmanhq.workers.dev/mcp

## Screenshots

![Claude imports the CSV and shows the failed rows](claude.png)

![ChatGPT imports the CSV and shows its status](chatgpt.png)

## What I built

(write in your own words)

## Problems I faced

1. Hyperdrive limit: our first Cloudflare account reached its limit of 10 Hyperdrive connections, so we used another account.
2. Wrong account: we accidentally created resources in the wrong Cloudflare account, and then deleted them.
3. JSON error: PowerShell removed the quotation marks, which made the command fail.
4. Error 500: the new database was missing the login tables. We created them and redeployed the application.
5. Import failed: the company had no customer data, so every order failed. We added sample customers and used their correct IDs.
6. ChatGPT 405 error: the connector was set up incorrectly, so ChatGPT guessed the results instead of running the import. We reconnected it correctly.
7. Wrong company: ChatGPT was connected to a different company that had no sample data. We connected it to the correct company to fix the issue.

## Reflection

(write in your own words: what I learned, what was hard and how I got past it, and what I will learn next on my own)
