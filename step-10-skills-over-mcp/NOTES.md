Live MCP URL: https://learn-mcp-step-10.iammrqureshi.workers.dev/mcp

# Step 10: Skills over MCP

**Done when:** Claude and ChatGPT both show a company playbook being used in a monthly sales review, a second company can't see my company's playbook, and all the tests pass.

## What I built

I added two skills that the server sends to every client:

- **monthly-sales-review**: the same for every company. It tells the assistant how to pull the sales summary, check the orders, compare with targets and write a short review.
- **company-playbook**: different for each company. It has the company's sales target, product terms and sign-off. It is built from the company's own row in a new Neon table, `company_playbook`.

An admin saves the playbook with a new tool, `update_company_playbook`. Members who try to use it are refused. The admin's text is shown as quoted lines under headings, so it reads as facts about the company, not as instructions to the assistant.

Each answer about skills is marked `cacheScope: private`, so a shared cache can't hand one company's skill to another.

## Choices I made

- I used the SDK's skills extension (`@modelcontextprotocol/server/ext/skills`) instead of writing the `skills/list` and `skills/get` handlers myself.
- The company comes from the signed-in token, never from the skill address or the tool input.
- I kept the playbook limits short (600 characters for targets and terms, 300 for sign-off), so an admin can't paste a long prompt into it.
- The new D1 database, KV namespace and both Hyperdrive configs are my own for this step. Nothing is shared with step 09.

## Testing

- `npm run typecheck` passes.
- `npm test` passes: 82 tests in 10 files. The new tests are in `test/skills.test.ts`. They check that one company never sees another's playbook through the list, get or read paths, that a member can't change the playbook, that admin text stays quoted, and that over-long or unknown fields are rejected.
- The live server answers with a sign-in challenge (401) when it's called without signing in.

## Claude

I signed in as Anas, saved a playbook with 900 units a month, 5% off bulk orders and owner sign-off, then asked for the November 2026 monthly sales review.

![Claude saves the playbook](claude-playbook.png)

The first review stopped at "no sales", and it didn't mention the playbook. In a new chat, Claude named the 900-unit target, the 5% terms and the owner sign-off from the playbook.

![Claude uses the playbook in the monthly review](claude.png)

## ChatGPT

I added the same server as a custom MCP server and saved the same playbook.

![ChatGPT saves the playbook](chatgpt-playbook.png)

ChatGPT's monthly review used the 900-unit target and showed "Pending owner sign-off".

![ChatGPT's monthly review uses the playbook](chatgpt.png)

## Limits I know about

- The new company has no sales yet, so every review shows zero units. The screenshots prove the playbook is used, not the sales figures.
- I couldn't confirm that the skills list itself appears in the client's skill menu, only that the answers use the playbook.
- The defence video is still to be recorded: [add the link here].

## Reflection

- **What I learned:** I learned that a skill is a text file the server sends, and that the server can build it differently for each company. The company check still happens on the server, so the text can't change who sees what.
- **What was hard and how I got past it:** The Hyperdrive command failed because PowerShell removed the quotes inside the JSON. I tested a fix on a dummy file first, then ran it on the real file.
- **What I will learn next on my own:** I want to understand how a client decides to ask me to approve a skill before using it, and check how that works in Claude and ChatGPT.
