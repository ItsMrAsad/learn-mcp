// npm run db:seed -- you@example.com
//
// Gives YOUR company (the one created when you first signed in) a copy of the
// demo company's sales, so your signed-in account has data to ask about.
// It finds your company in this step's D1 auth database, then calls
// staging.seed_company() in Neon. Running it twice does nothing the second time.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

const email = process.argv[2]?.trim().toLowerCase();
if (!email || !email.includes("@")) {
  console.error("Usage: npm run db:seed -- you@example.com");
  process.exit(1);
}

// 1. Find the user's companies in D1 (read-only query, through Wrangler).
const sql = `SELECT o.id AS orgId, o.name AS name FROM organization o JOIN member m ON m.organizationId = o.id JOIN user u ON u.id = m.userId WHERE lower(u.email) = '${email.replace(/'/g, "''")}'`;
// On Windows npx needs a shell, and the shell splits on spaces, so quote the SQL there.
const onWindows = process.platform === "win32";
const raw = execFileSync(
  "npx",
  ["wrangler", "d1", "execute", "learn-mcp-step-05-auth", "--remote", "--json", "--command", onWindows ? `"${sql}"` : sql],
  { encoding: "utf8", shell: onWindows },
);
const companies: { orgId: string; name: string }[] = JSON.parse(raw.slice(raw.indexOf("[")))[0].results;
if (companies.length === 0) {
  console.error(`No account with the email ${email}. Sign in once from Claude or ChatGPT first, then run this again.`);
  process.exit(1);
}

// 2. Seed each of their companies in Neon.
function databaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const line = readFileSync(join(import.meta.dirname, "..", ".dev.vars"), "utf8")
    .split(/\r?\n/)
    .find((l) => l.startsWith("DATABASE_URL="));
  const value = line?.slice("DATABASE_URL=".length).trim();
  if (!value) throw new Error("Set DATABASE_URL in .dev.vars first.");
  return value;
}

const client = new pg.Client({ connectionString: databaseUrl() });
client.on("error", (e) => console.error("database connection error:", e.message));
await client.connect();
try {
  for (const company of companies) {
    await client.query(`SELECT staging.seed_company($1)`, [company.orgId]);
    const { rows } = await client.query(`SELECT count(*)::int AS orders FROM orders WHERE org_id = $1`, [company.orgId]);
    console.log(`${company.name}: ${rows[0].orders} orders`);
  }
} finally {
  await client.end();
}
