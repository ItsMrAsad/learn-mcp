// npm run db:app-role -- dev    -> local `wrangler dev` uses the step-07-dev branch
// npm run db:app-role -- prod   -> the deployed Worker's Hyperdrive uses the step-07 branch
// npm run db:app-role -- enterprise -> a separate Hyperdrive for the enterprise database
//
// Gives stockroom_app (made by migration 0005) a fresh random password and
// LOGIN, then hands that login to whatever connects as it:
//   - dev:  writes CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE to
//           the git-ignored .env file, which `wrangler dev` reads;
//   - prod: creates the Hyperdrive config (query caching OFF) and puts its id
//           in wrangler.jsonc, or updates the password if it already exists.
// The password is never printed. Run it again any time to rotate it.

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkProductionOrigins, connectAsOwner, ownerUrl, targetFromArgs } from "./owner-env.ts";

const target = targetFromArgs();
if (target === "enterprise") checkProductionOrigins();
const root = join(import.meta.dirname, "..");
// Hex only, so it needs no escaping in SQL, a URL or a shell.
const password = randomBytes(24).toString("hex");

const client = await connectAsOwner(target);
try {
  // ALTER ROLE can't take a $1 parameter; the hex password is safe to inline.
  await client.query(`ALTER ROLE stockroom_app WITH LOGIN PASSWORD '${password}'`);
} finally {
  await client.end();
}
console.log("stockroom_app has a new password");

const owner = new URL(ownerUrl(target));
const database = owner.pathname.slice(1);

if (target === "dev") {
  const app = new URL(owner.href);
  app.username = "stockroom_app";
  app.password = password;
  const envPath = join(root, ".env");
  const key = "CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE";
  const lines = existsSync(envPath) ? readFileSync(envPath, "utf8").split(/\r?\n/).filter((l) => l && !l.startsWith(`${key}=`)) : [];
  lines.push(`${key}=${app.href}`);
  writeFileSync(envPath, lines.join("\n") + "\n");
  console.log("wrote the local Hyperdrive connection string to .env (git-ignored)");
} else {
  const configPath = join(root, "wrangler.jsonc");
  const config = readFileSync(configPath, "utf8");
  const enterprise = target === "enterprise";
  const binding = enterprise ? "HYPERDRIVE_ENTERPRISE" : "HYPERDRIVE";
  const resourceName = enterprise ? "learn-mcp-step-07-enterprise" : "learn-mcp-step-07";
  const placeholder = enterprise ? "REPLACE_WITH_YOUR_ENTERPRISE_HYPERDRIVE_ID" : "REPLACE_WITH_YOUR_HYPERDRIVE_ID";
  const configuredId = config.match(new RegExp(`"binding"\\s*:\\s*"${binding}",\\s*"id"\\s*:\\s*"([^"]+)"`))?.[1];
  const existing = configuredId && /^[0-9a-f]{32}$/.test(configuredId) ? configuredId : undefined;
  // Separate flags instead of one URL: nothing for the shell to misread.
  const origin = [
    "--origin-host", owner.hostname,
    "--origin-port", owner.port || "5432",
    "--database", database,
    "--origin-user", "stockroom_app",
    "--origin-password", password,
  ];
  const wrangler = (args: string[]) => {
    try {
      return execFileSync(process.execPath, [join(root, "node_modules", "wrangler", "bin", "wrangler.js"), "hyperdrive", ...args],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    } catch {
      // The spawned command includes a password. Never print its error object.
      throw new Error(`Wrangler could not configure ${resourceName}. Check login, resource limits and the Neon endpoint, then retry.`);
    }
  };

  if (existing) {
    wrangler(["update", existing, ...origin, "--caching-disabled"]);
    console.log(`updated Hyperdrive ${existing} with the new password`);
  } else {
    if (configuredId !== placeholder) throw new Error(`Set the ${binding} ID to its placeholder or existing resource ID first.`);
    const out = wrangler(["create", resourceName, ...origin, "--caching-disabled"]);
    const id = out.match(/[0-9a-f]{32}/)?.[0];
    if (!id) throw new Error("Hyperdrive was created but its id wasn't in the output. Run `npx wrangler hyperdrive list`.");
    writeFileSync(configPath, config.replace(placeholder, id));
    console.log(`created Hyperdrive ${id} (caching off) and put its id in wrangler.jsonc`);
  }
}
