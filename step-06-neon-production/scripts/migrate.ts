// npm run db:migrate -- dev     (the step-06-dev branch)
// npm run db:migrate -- prod    (the step-06 branch, what the deployed Worker uses)
//
// Applies the Neon migrations as the OWNER role, from .env.owner.

import { applyMigrations } from "./migrate-lib.ts";
import { connectAsOwner, targetFromArgs } from "./owner-env.ts";

const client = await connectAsOwner(targetFromArgs());
try {
  await applyMigrations(client);
} finally {
  await client.end();
}
