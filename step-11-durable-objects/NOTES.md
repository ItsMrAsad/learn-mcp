Live MCP URL: https://learn-mcp-step-11.asadurrehmanhq.workers.dev/mcp

# Step 11: Per-User State with Durable Objects

**Done when:** [write this in your own words]

## Screenshots

**Claude saves the draft as an order**

![Claude submits the draft as order WEB-1164](claude.png)

**ChatGPT saves the draft as an order**

![ChatGPT submits the draft as order WEB-1163](chatgpt.png)

## Problems I faced

Write each one in your own words: what happened, what you tried, and what fixed it. Use this list only as a checklist of what to cover.

- [ ] Hyperdrive limit: the account reached its limit of 10 Hyperdrive configs
- [ ] Hyperdrive commands run from the wrong folder
- [ ] Resources created on the first Cloudflare account instead of the second
- [ ] "Customer 1 not found": customer IDs in this database start at 97
- [ ] Draft shared between Claude and ChatGPT, because it belongs to the user, not the chat
- [ ] Deploy needs the auth secret passed as a file
- [ ] Sign-in address wrong after switching accounts

