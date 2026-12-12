import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";

declare global {
  namespace Cloudflare {
    interface Env {
      TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
    }
  }
}

// Same tables as production, created fresh in the test database.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
