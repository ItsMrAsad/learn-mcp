import { vectorLiteral } from "../src/embeddings.ts";
import { replacePolicy, splitPolicy } from "../src/retrieval.ts";
import { workersAiEmbedder } from "./embedding-cli.ts";
import { checkProductionOrigins, connectAsOwner } from "./owner-env.ts";
import { companyTier, fixtureDocument, policyBody } from "./retrieval-fixtures.ts";

const [tierArgument, orgId, ...extra] = process.argv.slice(2);
const company = companyTier.safeParse(tierArgument);
if (!company.success || !orgId || extra.length) {
  throw new Error("Usage: npm run embed -- shared|enterprise <Step 09 company id>");
}
checkProductionOrigins();
const embed = workersAiEmbedder();
const passages = splitPolicy(policyBody(company.data));
const db = await connectAsOwner(company.data === "shared" ? "prod" : "enterprise");
try {
  await db.query("BEGIN");
  await db.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
  const { rows: products } = await db.query<{ product_id: string; description: string }>(
    "SELECT product_id, COALESCE(description, stockroom_product_description(name, org_id, category_id)) AS description FROM products WHERE org_id = $1 ORDER BY product_id",
    [orgId],
  );
  if (!products.length) throw new Error("Seed the intended Step 09 company’s sales data before embedding.");
  const vectors = await embed(passages.map(({ content }) => content));
  await replacePolicy(db, orgId, fixtureDocument, passages, vectors);
  for (let offset = 0; offset < products.length; offset += 30) {
    const batch = products.slice(offset, offset + 30);
    const embeddings = await embed(batch.map(({ description }) => description));
    await db.query(
      `UPDATE products p SET description = batch.description, description_embedding = batch.embedding::vector
       FROM unnest($2::bigint[], $3::text[], $4::text[]) AS batch(id, description, embedding)
       WHERE p.org_id = $1 AND p.product_id = batch.id`,
      [orgId, batch.map((product) => product.product_id), batch.map((product) => product.description), embeddings.map(vectorLiteral)],
    );
  }
  await db.query("COMMIT");
  console.log(`Loaded ${passages.length} policy passages and ${products.length} catalog descriptions for the ${company.data} demo company.`);
} catch (error) {
  await db.query("ROLLBACK").catch(() => {});
  throw error;
} finally {
  await db.end();
}
