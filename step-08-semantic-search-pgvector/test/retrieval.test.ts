/// <reference types="vite/client" />
import { env } from "cloudflare:workers";
import { beforeAll, afterAll, expect, test } from "vitest";
import cases from "../evals/retrieval.json";
import sharedPolicy from "../evals/shared-policy.txt?raw";
import enterprisePolicy from "../evals/enterprise-policy.txt?raw";
import { readEmbeddings, vectorLiteral } from "../src/embeddings";
import { policyThreshold } from "../src/retrieval";
import { testEmbed } from "../src/test-embedder";
import { addMember, asOwner, callTool, isError, seedSales, signUp, tenantFor } from "./helpers";

let shared: Awaited<ReturnType<typeof tenantFor>>;
let enterprise: typeof shared;
let member: typeof shared;

async function putPolicy(tenant: typeof shared, document: string, body: string) {
  const preview = await callTool(tenant, "add_policy_document", { document, body });
  expect(preview.result.structuredContent.saved).toBe(false);
  const result = await callTool(tenant, "add_policy_document", {
    document, body, confirmation: preview.result.structuredContent.confirmation,
  });
  expect(result.result.structuredContent.saved).toBe(true);
}

beforeAll(async () => {
  const first = await signUp("PolicyShared");
  const second = await signUp("PolicyEnterprise");
  const third = await signUp("PolicyMember");
  await addMember(first.orgId, third.userId, "member");
  await asOwner((db) => db.query(
    `INSERT INTO tenants VALUES
       ('inherited-step-07-company', 'dedicated', 'HYPERDRIVE_ENTERPRISE'),
       ($1, 'dedicated', 'HYPERDRIVE_ENTERPRISE_STEP_08')`, [second.orgId],
  ));
  shared = await tenantFor(first.userId, first.orgId);
  enterprise = await tenantFor(second.userId, second.orgId);
  member = await tenantFor(third.userId, first.orgId);
  await putPolicy(shared, "Sales policy", sharedPolicy);
  await putPolicy(enterprise, "Sales policy", enterprisePolicy);
});

afterAll(async () => {
  if (enterprise) await asOwner((db) => db.query("DELETE FROM tenants WHERE org_id = $1", [enterprise.orgId]));
});

test("the fixed retrieval set finds ten cited rules and abstains twice", async () => {
  let found = 0;
  let abstained = 0;
  for (const scenario of cases) {
    const tenant = scenario.company === "shared" ? shared : enterprise;
    const result = await callTool(tenant, "search_sales_policy", { query: scenario.question });
    const { passages, abstained: ignored } = result.result.structuredContent;
    if (typeof scenario.expected === "string") {
      if (ignored && passages.length === 0) abstained++;
    } else {
      const { document, line } = scenario.expected;
      if (!ignored && passages.some((row: { document: string; line: number }) =>
        row.document === document && row.line === line)) found++;
    }
  }
  console.log(`Offline retrieval at ${policyThreshold}: found-in-top-three ${found}/10, correct abstentions ${abstained}/2.`);
  expect(found).toBe(10);
  expect(abstained).toBe(2);
});

test("shared and dedicated searches return only the signed-in company’s rule", async () => {
  expect(enterprise.binding).toBe("HYPERDRIVE_ENTERPRISE");
  const query = "What is the sales discount limit?";
  const sharedAnswer = await callTool(shared, "search_sales_policy", { query });
  const enterpriseAnswer = await callTool(enterprise, "search_sales_policy", { query });
  expect(sharedAnswer.result.structuredContent.passages.map((row: { content: string }) => row.content))
    .toEqual([expect.stringContaining("5 percent")]);
  expect(enterpriseAnswer.result.structuredContent.passages.map((row: { content: string }) => row.content))
    .toEqual([expect.stringContaining("15 percent")]);
  const wrongCompany = await callTool(enterprise, "search_sales_policy", { query, orgId: shared.orgId });
  expect(isError(wrongCompany)).toBe(true);
});

test("forced RLS hides passages when a query in the dedicated database misses its tenant filter", async () => {
  const { withTenantTransaction } = await import("../src/tenant-data");
  const rows = await withTenantTransaction(env.HYPERDRIVE_ENTERPRISE, shared.orgId, async (db) =>
    (await db.query("SELECT content FROM policy_passages")).rows,
  );
  expect(rows).toEqual([]);
});

test("members cannot replace policies and confirmations are bound to the caller and content", async () => {
  const args = { document: "Replacement test", body: "1. Credit is due in 10 days.\n\n2. Report damage within a day." };
  expect(isError(await callTool(member, "add_policy_document", args))).toBe(true);
  const result = await callTool(shared, "add_policy_document", args);
  const confirmation = result.result.structuredContent.confirmation;
  expect(isError(await callTool(enterprise, "add_policy_document", { ...args, confirmation }))).toBe(true);
  expect(isError(await callTool(shared, "add_policy_document", { ...args, body: "Different rule", confirmation }))).toBe(true);
  await putPolicy(shared, args.document, args.body);
  await putPolicy(shared, args.document, "1. Credit is due in 20 days.");
  expect(isError(await callTool(shared, "add_policy_document", { ...args, confirmation }))).toBe(true);
  const rows = await asOwner(async (db) => (await db.query(
    "SELECT line, content FROM policy_passages WHERE org_id = $1 AND document = $2",
    [shared.orgId, args.document],
  )).rows);
  expect(rows).toEqual([{ line: 1, content: "1. Credit is due in 20 days." }]);
});

test("the product tool returns the signed-in catalog's embedded product", async () => {
  await seedSales(shared.orgId);
  const description = "An insulated cooler for transporting vaccines.";
  const [vector] = await testEmbed([description]);
  await asOwner((db) => db.query(
    "UPDATE products SET description = $2, description_embedding = $3::vector WHERE org_id = $1 AND name = 'Vaccine Cooler 25L'",
    [shared.orgId, description, vectorLiteral(vector)],
  ));
  const result = await callTool(shared, "find_products", { query: "Something for immunization transport?" });
  expect(result.result.structuredContent.products).toEqual([
    { name: "Vaccine Cooler 25L", description, similarity: 1 },
  ]);
  const other = await callTool(enterprise, "find_products", { query: "Something for immunization transport?" });
  expect(other.result.structuredContent.products).toEqual([]);
});

test("a wrong-sized or zero embedding is rejected", () => {
  expect(() => readEmbeddings({ data: [[1, 2]] }, 1)).toThrow(/1,024/);
  expect(() => readEmbeddings({ data: [Array(1_024).fill(0)] }, 1)).toThrow(/1,024/);
});
