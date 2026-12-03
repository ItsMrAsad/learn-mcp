# Bootcamp feedback: Step 05

Problems I ran into, and how to get past them. Checked on 4 December 2026.

**1. You can test against real Postgres without an account.**
The step asks for tests against a real database, not a mock. PGlite (Postgres in WebAssembly) with `@electric-sql/pglite-socket` runs a real Postgres for the test run, and the Workers test runtime can connect to it with `pg`. Ask Claude to set it up.

**2. Windows blocks some ports.**
Starting the test Postgres on a fixed port failed with "permission denied". Let the computer choose a free port instead.

**3. The pg "socket has been closed" message is normal.**
With an error listener on the connection, you'll see it logged when a connection ends. It isn't a failure.

**4. Node can run the migration scripts as TypeScript.**
Node 26 runs `.ts` files directly, so `node scripts/migrate.ts` works with no build step.

**5. Seeding your own company needs your account first.**
The seed script looks up your company by email, so sign in once from Claude or ChatGPT before running it.

**6. Scripts that call `npx` can break on Windows.**
The seed script failed with "Unknown arguments" because Windows split the SQL into separate words. Wrapping the SQL in quotes fixed it. If a script works on Mac but not Windows, ask Claude to check the quoting.
