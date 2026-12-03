import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Runs the tests inside the real Workers runtime, using our wrangler config,
// with a local D1 that gets the same migrations as production.
export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations(path.join(__dirname, "migrations")),
          // Test-only values: a throwaway secret and the address tests call.
          BETTER_AUTH_SECRET: "test-secret-only-for-vitest-not-used-anywhere-else",
          BETTER_AUTH_URL: "http://localhost",
        },
      },
    })),
  ],
  test: {
    setupFiles: ["./test/apply-migrations.ts"],
    // The Workers runtime can take a few seconds to start on the first test.
    testTimeout: 20_000,
  },
});
