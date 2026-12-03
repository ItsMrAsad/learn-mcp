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

// Runs the tests inside the real Workers runtime, against a real Postgres
// (PGlite) that the test run owns, with the same migrations as Neon.
export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations(path.join(__dirname, "migrations")),
          // Test-only values: a throwaway secret, the address tests call, and
          // the test Postgres. None of these is a real credential.
          BETTER_AUTH_SECRET: "test-secret-only-for-vitest-not-used-anywhere-else",
          BETTER_AUTH_URL: "http://localhost",
          DATABASE_URL: `postgresql://postgres@127.0.0.1:${pgPort}/postgres`,
        },
      },
    })),
  ],
  test: {
    globalSetup: ["./test/postgres.global.ts"],
    setupFiles: ["./test/apply-migrations.ts"],
    // The Workers runtime can take a few seconds to start on the first test.
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
