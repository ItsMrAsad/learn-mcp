import { createServer } from "node:net";
import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Ask the computer for a free port for the test Postgres (some fixed ports
// are reserved on Windows). test/postgres.global.ts starts PGlite on it.
async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

const pgPort = Number(process.env.TEST_PG_PORT ?? (await freePort()));
process.env.TEST_PG_PORT = String(pgPort);
const enterprisePort = Number(process.env.TEST_ENTERPRISE_PG_PORT ?? (await freePort()));
process.env.TEST_ENTERPRISE_PG_PORT = String(enterprisePort);

// The test Postgres, used as the Hyperdrive binding's local connection string
// (the same variable `cf dev` reads). PGlite ignores the password;
// Hyperdrive just requires one.
const testDatabaseUrl = `postgresql://stockroom_app:test-only@127.0.0.1:${pgPort}/postgres`;
const enterpriseDatabaseUrl = `postgresql://stockroom_app:test-only@127.0.0.1:${enterprisePort}/postgres`;
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE = testDatabaseUrl;
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE = enterpriseDatabaseUrl;

// Runs the tests inside the real Workers runtime, against a real Postgres
// (PGlite) that the test run owns, with the same migrations as Neon.
export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      config: true,
      remoteBindings: false,
      miniflare: {
        // The pinned test runtime supports dates through 2026-12-06.
        // Remove this override once it supports the date in cloudflare.config.ts.
        compatibilityDate: "2026-12-10",
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations(path.join(import.meta.dirname, "migrations")),
          // Test-only values: a throwaway secret, the address tests call, and
          // the test Postgres. None of these is a real credential.
          BETTER_AUTH_SECRET: "test-secret-only-for-vitest-not-used-anywhere-else",
          BETTER_AUTH_URL: "http://localhost",
          TEST_EMBEDDINGS: "1",
        },
        // The Hyperdrive binding points at the test Postgres instead of Neon.
        hyperdrives: { HYPERDRIVE: testDatabaseUrl, HYPERDRIVE_ENTERPRISE: enterpriseDatabaseUrl },
        kvNamespaces: ["SETTINGS_CACHE"],
      },
    })),
  ],
  test: {
    globalSetup: ["./test/postgres.global.ts"],
    setupFiles: ["./test/apply-migrations.ts"],
    // The Workers runtime can take a few seconds to start on the first test.
    testTimeout: 30_000,
    // One test Postgres session is shared, and the isolation tests plant
    // bugs in it for a moment, so test files run one at a time.
    fileParallelism: false,
    hookTimeout: 120_000,
  },
});
