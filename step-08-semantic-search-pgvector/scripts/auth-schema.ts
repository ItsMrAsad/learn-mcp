// Used ONLY by the Better Auth CLI to generate the D1 schema (npm run auth:generate).
// It lists the same plugins as src/auth.ts, with a throwaway in-memory SQLite
// database so the CLI can run in Node. Keep the plugin list in sync with src/auth.ts.
import { DatabaseSync } from "node:sqlite";
import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { mcp } from "@better-auth/mcp";
import { cimd } from "@better-auth/cimd";

export const auth = betterAuth({
  baseURL: "http://localhost:8787",
  secret: "schema-generation-only-not-a-real-secret",
  database: new DatabaseSync(":memory:"),
  emailAndPassword: { enabled: true },
  plugins: [
    organization({ creatorRole: "admin" }),
    jwt(),
    mcp({ resource: "http://localhost:8787/mcp", loginPage: "/sign-in", consentPage: "/consent" }),
    cimd({ fetchClientMetadataResource: fetch, metadataProfile: "mcp-2026-07-28" }),
  ],
});
