// npm run db:migrate
//
// Applies the Neon migrations to the database in DATABASE_URL. It reads
// DATABASE_URL from your shell, or else from .dev.vars, so the connection
// string never has to be typed into a command or a chat.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { applyMigrations } from "./migrate-lib.ts";

function databaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  try {
    const line = readFileSync(join(import.meta.dirname, "..", ".dev.vars"), "utf8")
      .split(/\r?\n/)
      .find((l) => l.startsWith("DATABASE_URL="));
    const value = line?.slice("DATABASE_URL=".length).trim().replace(/^"|"$/g, "");
    if (value) return value;
  } catch {
    // no .dev.vars: fall through
  }
  throw new Error("Set DATABASE_URL in .dev.vars (copy .dev.vars.example) or in your shell.");
}

const client = new pg.Client({ connectionString: databaseUrl() });
client.on("error", (e) => console.error("database connection error:", e.message));
await client.connect();
try {
  // Print only the host, never the password.
  console.log(`migrating ${new URL(databaseUrl()).host}`);
  await applyMigrations(client);
} finally {
  await client.end();
}
