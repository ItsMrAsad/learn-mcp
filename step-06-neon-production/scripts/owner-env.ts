// The OWNER connection strings, for the scripts only (migrate, app-role,
// seed). They live in .env.owner, which git ignores, and never reach the
// Worker: the Worker connects through Hyperdrive as stockroom_app.
//
//   DATABASE_URL=...      the step-06 branch (production)
//   DEV_DATABASE_URL=...  the step-06-dev branch
//
// Every script takes `dev` or `prod` as its first argument.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

export type Target = "dev" | "prod";

export function targetFromArgs(): Target {
  const t = process.argv[2];
  if (t !== "dev" && t !== "prod") {
    console.error("Say which branch: `dev` (step-06-dev) or `prod` (step-06), e.g. npm run db:migrate -- dev");
    process.exit(1);
  }
  return t;
}

export function ownerUrl(target: Target): string {
  const name = target === "prod" ? "DATABASE_URL" : "DEV_DATABASE_URL";
  let value = process.env[name];
  if (!value) {
    try {
      const line = readFileSync(join(import.meta.dirname, "..", ".env.owner"), "utf8")
        .split(/\r?\n/)
        .find((l) => l.startsWith(`${name}=`));
      value = line?.slice(name.length + 1).trim().replace(/^["']|["']$/g, "");
    } catch {
      // no .env.owner yet
    }
  }
  if (!value) throw new Error(`Put ${name}=<owner connection string> in .env.owner first (see .dev.vars.example).`);
  return value;
}

export async function connectAsOwner(target: Target): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: ownerUrl(target) });
  client.on("error", (e) => console.error("database connection error:", e.message));
  await client.connect();
  // Print only the host, never the password.
  console.log(`${target}: ${new URL(ownerUrl(target)).host}`);
  return client;
}
