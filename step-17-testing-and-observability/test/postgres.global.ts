// Starts a real Postgres (PGlite, Postgres compiled to WebAssembly) for the
// test run and applies the same migrations as Neon, with the same runner.
// Tests then talk to it over TCP with pg, exactly like the Worker talks to
// Neon. No mock: a wrong SQL statement fails here just as it would on Neon.

import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { vector } from "@electric-sql/pglite-pgvector";
import pg from "pg";
import { applyMigrations } from "../scripts/migrate-lib.ts";

async function startDatabase(port: number) {
  const db = await PGlite.create({ extensions: { vector } });
  const server = new PGLiteSocketServer({ db, port, host: "127.0.0.1", maxConnections: 20 });
  await server.start();

  const client = new pg.Client({ connectionString: `postgresql://postgres@127.0.0.1:${port}/postgres` });
  await client.connect();
  await applyMigrations(client, () => {});
  // Running them twice must do nothing: the runner remembers what it applied.
  const second = await applyMigrations(client, () => {});
  if (second.length !== 0) throw new Error("Migrations ran twice");
  // From here on, every query runs as the Worker's least-privilege role, so
  // row-level security applies just as it does on Neon. (PGlite has ONE
  // session shared by all connections and ignores the login user, so the
  // role is set once for the whole session. test/helpers.ts asOwner()
  // switches back for one transaction when a test needs the owner.)
  await client.query("SET ROLE stockroom_app");
  await client.end();

  return async () => {
    await server.stop();
    await db.close();
  };
}

export default async function () {
  const stopShared = await startDatabase(Number(process.env.TEST_PG_PORT));
  try {
    const stopEnterprise = await startDatabase(Number(process.env.TEST_ENTERPRISE_PG_PORT));
    return async () => { await Promise.all([stopShared(), stopEnterprise()]); };
  } catch (error) {
    await stopShared();
    throw error;
  }
}
