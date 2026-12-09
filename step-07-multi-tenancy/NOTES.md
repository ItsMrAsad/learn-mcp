Live MCP URL: https://learn-mcp-step-07.iammrqureshi.workers.dev/mcp

# Step 07: One server for many companies

**Done when:** I can use Claude and ChatGPT to open either company’s own orders, get no result for the other company’s order, and show that only an admin can save company settings.

I kept most Stockroom companies in shared sales tables and set up a separate Neon database for the enterprise company. Both use row-level security. The company comes from the verified sign-in, and the server checks the person's current membership each time they call it. I can reconnect to pick another company. [My tenancy decision and evidence](TENANCY.md)

## What changed

- Company admins can change their settings and invite or remove ordinary members. The settings are saved to Neon, and KV caches each company's settings under its own key.
- I made `step-07` from `step-06` and created a separate enterprise project. The new databases use their own Hyperdrive connections, and Step 07 has its own D1 sign-in database.
- One connection entry initially had whitespace the script did not accept. I fixed it with Codex and checked both databases before applying the migrations.

## How to check it

```powershell
npm install
npm run typecheck
npm test
```

I checked that TypeScript and all 68 automated tests passed. The tests covered separate databases, company settings, invitation acceptance, and access after removal or demotion. I deployed the Worker with Codex and checked that the live sign-in and invitation pages loaded. The MCP endpoint asked me to sign in when I called it without a token.

## Live screenshots

I reconnected Stockroom in Claude as Anas and chose Asad’s Enterprise company. I could see order `130`. When I looked up Shared order `646`, Stockroom said `No orders match.`

![Claude retrieves the Enterprise order and refuses the Shared order](claude.png)

I tried to save the Enterprise settings from that same Claude connection. Stockroom returned `403` because I joined Enterprise as a member.

![Claude shows a 403 for a member attempting an admin-only settings update](claude-member-refused.png)

I signed in to Stockroom as Asad in ChatGPT. I found Enterprise order `130` and got no match for Shared order `646`.

![ChatGPT shows the Enterprise order and no match for the Shared order](chatgpt.png)

I tried the settings update again in ChatGPT while signed in as the Enterprise admin. Stockroom accepted the save and returned the same values I sent.

![ChatGPT shows a successful settings update by the Enterprise admin](chatgpt-admin-update.png)

ChatGPT kept signing me in as Asad. I invited Asad into Anas’s company, verified his email, and accepted the invitation. When I reconnected Stockroom in ChatGPT as Asad, I chose Anas’s company. Stockroom found Shared order `646` and returned no match for Enterprise order `130`.

![ChatGPT shows the Shared order and no match for the Enterprise order](chatgpt-shared.png)

I checked the demo order counts directly in both Neon databases. Each company had 129 orders in its assigned database and zero in the other database. [Database verification and live results](TENANCY.md)

## Known limits

- This bootcamp setup sends no email. An invitee needs a verified address, and I share the invite link privately.
- I use the live `step-07` branch and separate enterprise database. The automated tests use local databases. Optional per-company single sign-on is outside my Step 07 setup.

## What I would improve

- I would show the current Stockroom account and company before the connection finishes, with a **Use another account** button. ChatGPT kept connecting as Asad without showing me a way to change accounts, so I repeated the same steps several times.
- I would tell the user why the company picker didn’t appear when their account belongs to only one company. After reconnecting, I would show which company they ended up in before they try an order lookup.
- I would give each company a clearly named demo order and put the expected results in a small table before testing. Both companies started with the same sales fixtures, so it was hard to see at first what the two databases were doing.

## My reflection

- **What I learned** — I used the database counts to confirm where the orders were stored and the two order IDs to check what each sign-in could see.
- **What was hard and how I got past it** — It was frustrating to reconnect and still land in Asad’s company without seeing a choice. I got past it by inviting Asad into Anas’s company, verifying his email, and reconnecting with the same account. Then I could choose the Shared company and prove the order results changed.
- **What I’ll learn next** — In Step 08, I want to see how the same company boundary applies when I search policy documents and how I can check that the answer cites the right company’s policy.
