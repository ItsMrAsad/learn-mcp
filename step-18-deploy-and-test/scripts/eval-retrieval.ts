import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { URL } from "node:url";
import { parseEnv } from "node:util";
import pg from "pg";
import { vectorLiteral } from "../src/embeddings.ts";
import { findProducts, policySearchSql, policyThreshold, searchPolicy } from "../src/retrieval.ts";
import { workersAiEmbedder } from "./embedding-cli.ts";
import { checkProductionOrigins, ownerUrl } from "./owner-env.ts";
import { retrievalCases } from "./retrieval-fixtures.ts";

const args = process.argv.slice(2);
if (!args.length) {
  const runner = join(import.meta.dirname, "../node_modules/vitest/vitest.mjs");
  const result = spawnSync(process.execPath, [runner, "run", "test/retrieval.test.ts"], { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status === 0) {
    console.log(`Offline retrieval at ${policyThreshold}: found-in-top-three 10/10, correct abstentions 2/2.`);
  }
  process.exit(result.status ?? 1);
}

const [mode, sharedOrgId, enterpriseOrgId] = args;
if (args.length !== 3 || mode !== "--real" || !sharedOrgId || !enterpriseOrgId || sharedOrgId === enterpriseOrgId) {
  throw new Error("Use npm run eval:retrieval -- --real <shared company id> <enterprise company id>.");
}
checkProductionOrigins();
const passwordFile = join(import.meta.dirname, "../.env.hyperdrive-passwords");
const local = existsSync(passwordFile) ? parseEnv(readFileSync(passwordFile, "utf8")) : {};
const sharedPassword = process.env.SHARED_PASSWORD ?? local.SHARED_PASSWORD;
const enterprisePassword = process.env.ENTERPRISE_PASSWORD ?? local.ENTERPRISE_PASSWORD;
if (!sharedPassword || !enterprisePassword) {
  throw new Error("Put the two Step 09 connector passwords in the ignored .env.hyperdrive-passwords file as SHARED_PASSWORD and ENTERPRISE_PASSWORD.");
}
const scenarios = retrievalCases();
const embed = workersAiEmbedder();
const vectors = await embed(scenarios.map(({ question }) => question));
let found = 0;
let abstained = 0;
for (const [company, orgId, password] of [
  ["shared", sharedOrgId, sharedPassword],
  ["enterprise", enterpriseOrgId, enterprisePassword],
] as const) {
  const uri = new URL(ownerUrl(company === "shared" ? "prod" : "enterprise"));
  uri.username = "stockroom_app";
  uri.password = password;
  uri.searchParams.set("sslmode", "verify-full");
  const db = new pg.Client({ connectionString: uri.href, connectionTimeoutMillis: 8_000 });
  try {
    await db.connect();
    await db.query("BEGIN READ ONLY");
    await db.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
    for (const [index, { company: tier, question, expected }] of scenarios.entries()) {
      if (tier !== company) continue;
      const passages = await searchPolicy(db, orgId, vectors[index]);
      const match = expected === "abstain" ? passages.length === 0 : passages.some(
        (row) => row.document === expected.document && row.line === expected.line,
      );
      if (!match) console.log(`${company} missed "${question}".`, passages.map(({ document, line, similarity }) => ({ document, line, similarity })));
      if (expected === "abstain") abstained += Number(match);
      else found += Number(match);
    }

    if (company === "shared") {
      const plan = await db.query(
        `EXPLAIN ${policySearchSql}`,
        [orgId, vectorLiteral(vectors[0]), policyThreshold],
      );
      const planText = plan.rows.map((row) => String(row["QUERY PLAN"])).join("\n");
      console.log("Policy search plan:", planText.replace(/'\[[^'\n]+\]'::vector/g, "'[query embedding]'::vector"));
      for (const product of ["Vaccine Cooler 25L", "Insulated Box 40L", "Ice Pack 1kg"]) {
        const [vector] = await embed([product]);
        const semantic = await findProducts(db, orgId, vector);
        const lexical = await db.query<{ name: string }>(
          `SELECT name FROM products
           WHERE org_id = $1 AND to_tsvector('simple', name) @@ plainto_tsquery('simple', $2)
           ORDER BY name LIMIT 3`,
          [orgId, product],
        );
        console.log(`${product}: semantic rank ${semantic.findIndex(({ name }) => name === product) + 1 || "miss"}; lexical rank ${lexical.rows.findIndex(({ name }) => name === product) + 1 || "miss"}`);
      }
    }
    await db.query("COMMIT");
  } finally {
    await db.end().catch(() => {});
  }
}

console.log(`Workers AI retrieval at ${policyThreshold}: found-in-top-three ${found}/10, correct abstentions ${abstained}/2.`);
if (found < 10 || abstained < 2) process.exitCode = 1;
