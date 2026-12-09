// npm run db:migrate -- dev     (the step-07-dev branch)
// npm run db:migrate -- prod    (the step-07 branch, what the deployed Worker uses)
// npm run db:migrate:all        (both the shared and dedicated databases)
//
// Applies the Neon migrations as the OWNER role, from .env.owner.

import { applyMigrations } from "./migrate-lib.ts";
import { checkProductionOrigins, connectAsOwner, targetFromArgs } from "./owner-env.ts";

const all = process.argv[2] === "all";
if (all || process.argv[2] === "enterprise") checkProductionOrigins();
const targets = all ? (["prod", "enterprise"] as const) : [targetFromArgs()];

for (const target of targets) {
  const client = await connectAsOwner(target);
  try {
    await applyMigrations(client);
  } finally {
    await client.end();
  }
}
