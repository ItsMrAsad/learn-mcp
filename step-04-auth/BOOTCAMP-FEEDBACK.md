# Bootcamp feedback: Step 04

Problems I ran into, and how to get past them. Checked on 4 December 2026.

**1. Use today's date in UTC, not your own.**
In Pakistan it was already the next day, and the tests refused to start because the compatibility date was "in the future". Ask Claude to use the UTC date.

**2. Better Auth's client metadata fetcher doesn't work on Workers.**
The fetcher in `@better-auth/cimd/node` needs Node's DNS tools. Ask Claude to write a small Workers version that only allows HTTPS, refuses redirects and lets 304 through.

**3. Better Auth logs an error at startup.**
If you see "Disallowed operation called within global scope", Better Auth is being set up while the Worker starts. Ask Claude to create it on the first request instead.

**4. The sign-in flow needs your own pages.**
Better Auth gives you the OAuth server, but not the sign-in, allow and choose-company pages. Ask Claude for small plain-HTML pages that pass on the signed `oauth_query`.

**5. Say no when Wrangler offers to add the database for you.**
Like the KV namespace, Wrangler suggests its own binding name. The code expects `DB` for D1 and `NOTES` for KV.

**6. You'll probably end up with two accounts.**
Each app opens the sign-in page separately, and it's easy to create a new account in each. That's fine, but you won't see the same notes in both. Sign in with the same email in both if you want them to match.
