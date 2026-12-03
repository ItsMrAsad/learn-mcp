Live MCP URL: https://learn-mcp-step-06.iammrqureshi.workers.dev/mcp

# Step 06: Neon in production

After step 5 my server could answer questions about sales, but honestly it wasn't ready for a real client. It opened a fresh connection to Neon on every single call, it could only read, and the only thing keeping one company out of another's data was me remembering to write `org_id = $1` in every query. If I forgot once, that's a leak.

Stockroom's customers want more now. They want to scroll through their orders, see totals, and place new orders from the chat. So this step was about making the database side production-ready.

## What I did

1. Copied step 05 into this folder and renamed everything to `learn-mcp-step-06`. It has its own D1 sign-in database (`learn-mcp-step-06-auth`) and its own secret, so step 5 is untouched.
2. Made a new Neon branch called `step-06`, branched off `step-05`. I set auto-delete to **Never**, because the default was "after 1 day" and that would have killed my live server before grading.
3. Wrote one new migration, `0005_production_access.sql`, which does the real work:
   - makes a role called `stockroom_app` for the Worker. No superuser, no BYPASSRLS, can't create databases or roles;
   - turns on row-level security on all six business tables, and **forces** it, so it applies to the table owner as well;
   - adds one policy per table that only lets a query see or write rows where `org_id` matches the company set for that transaction;
   - lets the app role read, and add orders. It can't update, delete, truncate or change the schema.
4. Ran `npm run db:app-role -- prod`. It gives `stockroom_app` a random password and creates the Hyperdrive config with **query caching turned off**. The password never shows on screen and never goes in git.
5. The Worker now has **no database password at all**. It only talks to Neon through the Hyperdrive binding. The owner connection string sits in `.env.owner` (git-ignored) and only my scripts use it.
6. Every tool goes through one helper, `forTenant()`. It opens a transaction, sets the company from the signed-in user's token, and only then runs the query.
7. Added three tools: `list_orders`, `get_sales_summary` and `create_order`.

## Why I made these choices

- **Hyperdrive.** A Worker can't keep a pool of connections between requests, so every call was doing a full TLS handshake and Postgres login. Hyperdrive keeps the pool warm next to Neon.
- **Caching off.** This one surprised me. Hyperdrive caches by the SQL text. The same `SELECT` for two different companies looks exactly the same to it, so a cached answer for company A could be served to company B. So I turned it off.
- **Forced row-level security.** Now, even if I write a query and forget the `org_id` filter, the database still hides other companies' rows. And if no company is set at all, the query just sees nothing. It fails closed.
- **I made the role in SQL, not in the Neon console.** A role made in the console gets added to `neon_superuser` and gets BYPASSRLS, which skips every policy I wrote.

## The three new tools

- **`list_orders`** shows the newest orders first, 1 to 50 per page, and you can filter by customer or date. It gives back a `next_cursor`, and the model passes that back to get the next page. If someone sends a fake cursor, it gets a clear error instead of a crash.
- **`get_sales_summary`** gives totals by month, customer, product or category. It only lists the top groups so the reply stays small, but the grand total still counts everything.
- **`create_order`** is the only tool that writes. It checks the input with Zod, copies today's list price onto each line, and saves the order and all its lines in **one transaction**. If any line is bad, nothing gets saved.

## The problem I hit on the live database

My first `npm run db:migrate -- prod` failed with:

```
Migration 0005_production_access.sql failed: permission denied to alter role
```

My tests had all passed, so this confused me at first. It turns out the owner on Neon (`neondb_owner`) is **not** a real Postgres superuser, and Postgres doesn't let a non-superuser touch the SUPERUSER flag at all, not even to switch it off. My tests run on a local database as a superuser, so they never hit this.

The good part: the migration runs in a transaction, so it rolled back and left nothing half done. I replaced the `ALTER ROLE ... NOSUPERUSER ...` line with a check that stops the migration if the role ever has SUPERUSER, BYPASSRLS, CREATEDB or CREATEROLE. After that it went through.

Then I checked the live `step-06` branch myself:
- `stockroom_app` is not a superuser and has no BYPASSRLS.
- Row-level security is on **and forced** on `categories`, `customers`, `products`, `orders`, `order_items` and `staging.flat_sales`.

Lesson for me: passing tests locally doesn't mean it works on the real host.

## Testing

60 tests, all passing. They run against a real Postgres (PGlite), not a fake, so bad SQL actually fails.

- **The data matrix.** It acts as company A and tries every table and every tool. It finds nothing that belongs to company B, can't write for B, and gets the same "not found" for B's customer as for a customer that doesn't exist. With no company set, it sees nothing.
- **Planted bugs.** I put three bugs in on purpose to see if the tests catch them:
  1. a policy whose `WITH CHECK` is just `true`: caught;
  2. a query that runs outside `forTenant`: caught;
  3. a query with no `org_id` filter: the matrix **can't** catch this one, because RLS still hides the rows and everything looks fine. So I added a second check that runs every tool with RLS bypassed and makes sure each query still filters by `org_id`. That one catches it.
- **Roles.** The app role can read and add orders, but can't update, delete, truncate, change the schema, or call the seed function.
- **Tools.** Paging returns every order exactly once, the summary adds up to all 129 orders, and `create_order` rejects bad input with a message you can fix and saves nothing if one line fails.

## What I saw in Claude and ChatGPT

I connected Claude with one account (Anas) and ChatGPT with another (Asad). Each signup gets its own company, and I seeded both with `npm run db:seed` so each has 129 orders.

**The connectors.** Both point at the step-06 URL. Claude lists all 7 tools, with `create_order` as the only write tool.

![Claude connector](claude-connector.png)
![ChatGPT connector](chatgpt-connector.png)

**ChatGPT showed 0 orders at first.** I asked "Show me my latest 10 orders" and got nothing. I thought something was broken. Then we checked and found ChatGPT had signed in with my second account, whose company was still empty. It couldn't see the first company's 129 orders, which is exactly what row-level security should do. After I seeded that company, the orders showed up.

![ChatGPT, empty company](chatgpt.png)

**Claude didn't guess.** I pasted the test prompt with the placeholders still in it (`<a name from the list>`). Instead of making up a customer, Claude looked up my real customers (Indus Pharmacy, Peshawar Mart, Gwadar Seafood and more) and asked which one I meant.

![Claude asks which customer](claude.png)

**My Neon branches.** `step-06` is a child of `step-05`, and nothing expires.

![Neon branches](neon-branches.png)

## Run it

```powershell
npm install
npm test
npm run db:migrate:remote          # D1 sign-in tables
npm run db:migrate -- prod         # Neon step-06 branch (owner string from .env.owner)
npm run db:app-role -- prod        # app role password + Hyperdrive (caching off)
npx wrangler secret put BETTER_AUTH_SECRET
npm run deploy
npm run db:seed -- my@email.com    # after signing in once
```

## Known limits

- **I skipped the separate dev branch.** The step asks for one Neon branch for development and one for production. I made `step-06-dev` too, but I found two branches confusing, so I decided to work only on `step-06`. That means `npm run dev` isn't hooked up to a database. The tests use their own local database, so they never touch the live data.
- The Neon owner role has BYPASSRLS, so forced RLS doesn't stop the **owner**. Only my scripts use the owner, and the seed function sets the company for each transaction anyway. The Worker never logs in as the owner.
- You can create orders, but not change or cancel them yet.

