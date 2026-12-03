Live MCP URL: https://learn-mcp-step-04.iammrqureshi.workers.dev/mcp

Defence video: _link to be added_

# Step 04: sign-in, companies and roles

Stockroom sells to companies, so anyone with the URL reading everyone's notes wasn't okay anymore. Now you have to sign in when you add the connector, every user belongs to a company with a role (admin or member), and each user only sees their own notes.

**Done when:** Claude and ChatGPT both make you sign in, each user sees only their own notes, and only admins can list the company's members.

## What I did

1. Copied Step 03 and renamed it to `learn-mcp-step-04`, with its own KV namespace (`learn-mcp-step-04-notes`) and a new D1 database (`learn-mcp-step-04-auth`) that holds only sign-in data.
2. Added **Better Auth** with four plugins:
   - `organization()` for companies and roles. A new user gets their own company, with themselves as admin.
   - `jwt()` so tokens are signed and the public keys are published.
   - `mcp()` so the Worker is the OAuth server for `/mcp` and serves the discovery info Claude and ChatGPT look for.
   - `cimd()` so a client can identify itself with a Client ID Metadata Document (a URL to a JSON file about it). Dynamic Client Registration is on only as the fallback the spec still allows.
3. Made three small pages: **sign in / create account**, **allow access**, and **choose a company** (only shown if you're in more than one).
4. Generated the database tables with Better Auth's CLI (`npm run auth:generate`) and applied them (`npm run db:migrate:remote`).
5. Protected `/mcp`: without a valid token it answers **401** and points to the sign-in info.
6. Made the notes per user: every KV key is now `org:<orgId>:user:<userId>:note:<noteId>`.
7. Added `list_company_members`, which only admins can use.
8. Set the secret with `wrangler secret put BETTER_AUTH_SECRET`, deployed, and signed in from Claude and ChatGPT.

## How a call finds out who you are

1. Claude or ChatGPT sends the request with the token it got when I signed in.
2. `/mcp` checks the token: signature, issuer, expiry, and that it was made for this `/mcp` URL only.
3. The **user** comes from the token's subject, and the **company** from its `org_id` claim, which was set when I chose the company while connecting.
4. The **role** is looked up in the `member` table on every request. It's not stored in the token, so if someone is removed or made a member, it counts on their next call.
5. The tools get this as the tenant and use it for every KV key. No tool takes a company or user id as input.

## Tenant isolation

The company and user never come from what the model sends. They come from the verified token and the database. That's why user B can't read user A's note even if B somehow knows the note's id: the key B's request looks up starts with B's own company and user id, so it can't reach A's note.

The tests prove it: another user can't list, read, delete or attach my note; two people in the same company are kept apart too; someone removed from a company is blocked on the next call; and a demoted admin can't list members anymore.

## What I saw

- **Claude** (`claude.png`, `claude-connector.png`): the connector says "Sign-in required" and "Connected", lists `list_company_members` with the read-only tools, and answered "Who are the members of my company?" with me as **Admin**.
- **ChatGPT** (`chatgpt.png`, `chatgpt-plugin.png`): I signed in with OAuth and it called `list_notes`, which said I had no notes.
- I signed in with a **different account** in each app (Anas in Claude, Asad in ChatGPT), so each got its own company. Neither can see the other's notes.

## Problems I hit

- The compatibility date: I first used today's date in Pakistan, but it's checked against UTC, so tests refused to start. I changed it to the UTC date.
- Better Auth's ready-made fetcher for client metadata documents needs Node's DNS tools, which Workers don't have. I wrote a small Workers version that only allows HTTPS, refuses redirects (301, 302, 303, 307, 308) and lets 304 through.
- Better Auth tried to set itself up while the Worker was starting, which Cloudflare doesn't allow, so I made it set up on the first request instead.
- Testing the whole browser sign-in in automated tests isn't practical, so the tests check the token rejection and discovery info directly, and call the tools as a known user. I tested the real sign-in by hand in Claude and ChatGPT.

## Run it

```powershell
npm install
npm run db:migrate:local
npm test            # 30 tests
npm run dev         # needs a .dev.vars: copy .dev.vars.example
npm run db:migrate:remote
npm run deploy
```

## Known limits

- Dynamic Client Registration is on as a fallback, so any app can register itself. It still can't do anything until a user signs in and clicks Allow.
- The "notes changed" message from Step 03 isn't split by company yet. It carries no data, only "something changed".
- I didn't add the optional company single sign-on (SSO) part.
