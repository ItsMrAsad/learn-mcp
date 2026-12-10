// The OWNER connection strings, for the scripts only (migrate, app-role,
// seed). They live in .env.owner, which git ignores, and never reach the
// Worker: the Worker connects through Hyperdrive as stockroom_app.
//
//   DATABASE_URL=...      the step-10 branch (production)
//   DEV_DATABASE_URL=...  the step-10-dev branch
//   ENTERPRISE_DATABASE_URL=...  the dedicated Neon project
//
// Pass `dev`, `prod` or `enterprise` as the target.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

export type Target = "dev" | "prod" | "enterprise";

export function targetFromArgs(): Target {
  const t = process.argv[2];
  if (t !== "dev" && t !== "prod" && t !== "enterprise") {
    console.error("Choose `prod`, `enterprise` or `dev`, e.g. npm run db:migrate -- prod");
    process.exit(1);
  }
  return t;
}

export function ownerUrl(target: Target): string {
  const name = { prod: "DATABASE_URL", dev: "DEV_DATABASE_URL", enterprise: "ENTERPRISE_DATABASE_URL" }[target];
  let value = process.env[name];
  if (!value) {
    try {
      const entry = new RegExp(`^\\s*${name}\\s*=\\s*(.*)$`);
      value = readFileSync(join(import.meta.dirname, "..", ".env.owner"), "utf8")
        .split(/\r?\n/)
        .map((line) => line.match(entry)?.[1])
        .find((match) => match !== undefined)
        ?.trim().replace(/^["']|["']$/g, "");
    } catch {
      // no .env.owner yet
    }
  }
  if (!value) throw new Error(`Put ${name}=<owner connection string> in .env.owner first (see .dev.vars.example).`);
  return value;
}

export function checkProductionOrigins(): void {
  const shared = new URL(ownerUrl("prod"));
  const enterprise = new URL(ownerUrl("enterprise"));
  if (shared.hostname.replace(/-pooler(?=\.)/, "") === enterprise.hostname.replace(/-pooler(?=\.)/, "")) {
    throw new Error("The shared and enterprise databases need separate Neon endpoints for independent app credentials.");
  }
}

export async function connectAsOwner(target: Target): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: ownerUrl(target) });
  client.on("error", (e) => console.error("database connection error:", e.message));
  await client.connect();
  // Print only the host, never the password.
  console.log(`${target}: ${new URL(ownerUrl(target)).host}`);
  return client;
}
