// Prepare a local database login or a password-free Hyperdrive request.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { URL } from "node:url";
import { checkProductionOrigins, connectAsOwner, ownerUrl, targetFromArgs } from "./owner-env.ts";

const target = targetFromArgs();
const root = join(import.meta.dirname, "..");
if (target !== "dev") checkProductionOrigins();
const owner = new URL(ownerUrl(target));

if (target === "dev") {
  const password = randomBytes(24).toString("hex");
  const client = await connectAsOwner(target);
  try {
    // ALTER ROLE cannot bind a PostgreSQL query parameter. This value is hex only.
    await client.query(`ALTER ROLE stockroom_app WITH LOGIN PASSWORD '${password}'`);
  } finally {
    await client.end();
  }

  owner.username = "stockroom_app";
  owner.password = password;
  const envPath = join(root, ".env");
  const key = "CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE";
  const previous = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
  const lines = previous.split(/\r?\n/).filter((line) => line && !line.startsWith(`${key}=`));
  writeFileSync(envPath, [...lines, `${key}=${owner.href}`, ""].join("\n"));
  console.log("Wrote the development Hyperdrive connection string to the ignored .env file.");
} else {
  const enterprise = target === "enterprise";
  const name = enterprise ? "learn-mcp-step-08-enterprise" : "learn-mcp-step-08";
  const request = {
    name,
    origin: {
      scheme: "postgres",
      host: owner.hostname,
      port: Number(owner.port || "5432"),
      database: decodeURIComponent(owner.pathname.slice(1)),
      user: "stockroom_app",
      password: "PASTE-PASSWORD-HERE",
    },
    caching: { disabled: true },
  };
  writeFileSync(join(root, "hyperdrive.json"), JSON.stringify(request, null, 2) + "\n", { flag: "wx" });
  console.log(`Prepared ignored hyperdrive.json for ${name}. Insert the connector role password privately and run:`);
  console.log("node ./node_modules/cf/bin/cf hyperdrive create --body (Get-Content hyperdrive.json -Raw)");
}
