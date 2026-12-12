import type { Client } from "pg";
import { z } from "zod";
import { vectorLiteral } from "./embeddings.ts";

// Calibrate with real-model evals before publishing. The offline eval tests the retrieval path.
export const policyThreshold = 0.55;
export const DocumentName = z.string().trim().min(1).max(100);
export const DocumentBody = z.string().trim().min(1).max(12_000);

export class InvalidDocument extends Error {}

export function splitPolicy(body: string) {
  const passages = body.split(/\r\n|\n|\r/).flatMap((text, index) => {
    const content = text.trim();
    return content ? [{ line: index + 1, content }] : [];
  });
  if (!passages.length || passages.length > 30 || passages.some(({ content }) => content.length > 800)) {
    throw new InvalidDocument("Use 1–30 rules, one rule per line, with at most 800 characters per line.");
  }
  return passages;
}

export const Citation = z.object({
  document: DocumentName,
  line: z.number().int().positive(),
  content: z.string(),
  similarity: z.number(),
});
export const ProductMatch = z.object({
  name: z.string(),
  description: z.string(),
  similarity: z.number(),
});

export const policySearchSql =
  `SELECT document, line, content, 1 - (embedding <=> $2::vector) AS similarity
       FROM policy_passages
      WHERE org_id = $1 AND 1 - (embedding <=> $2::vector) >= $3
      ORDER BY embedding <=> $2::vector, document, line
      LIMIT 3`;

export async function searchPolicy(db: Client, orgId: string, vector: number[], threshold = policyThreshold) {
  const result = await db.query<z.infer<typeof Citation>>(
    policySearchSql,
    [orgId, vectorLiteral(vector), threshold],
  );
  return result.rows;
}

export async function findProducts(db: Client, orgId: string, vector: number[]) {
  const result = await db.query<z.infer<typeof ProductMatch>>(
    `SELECT name, description, 1 - (description_embedding <=> $2::vector) AS similarity
       FROM products
      WHERE org_id = $1 AND description_embedding IS NOT NULL AND description IS NOT NULL
        AND 1 - (description_embedding <=> $2::vector) >= $3
      ORDER BY description_embedding <=> $2::vector, name
      LIMIT 3`,
    [orgId, vectorLiteral(vector), policyThreshold],
  );
  return result.rows;
}

export async function replacePolicy(
  db: Client, orgId: string, document: string,
  passages: ReturnType<typeof splitPolicy>, vectors: number[][], expectedRevision?: string,
) {
  // Lock this revision through commit. A replay cannot replace a newer version.
  const { rowCount } = await db.query(
    `INSERT INTO policy_documents AS current (org_id, document)
     SELECT $1, $2
     WHERE $3::bigint IS NULL OR $3::bigint = 0
       OR EXISTS (SELECT 1 FROM policy_documents WHERE org_id = $1 AND document = $2)
     ON CONFLICT (org_id, document) DO UPDATE SET revision = current.revision + 1
     WHERE $3::bigint IS NULL OR current.revision = $3::bigint`,
    [orgId, document, expectedRevision ?? null],
  );
  if (!rowCount) return false;
  await db.query("DELETE FROM policy_passages WHERE org_id = $1 AND document = $2", [orgId, document]);
  await db.query(
    `INSERT INTO policy_passages (org_id, document, line, content, embedding)
     SELECT $1, $2, line, content, embedding::vector
     FROM unnest($3::int[], $4::text[], $5::text[]) AS rows(line, content, embedding)`,
    [orgId, document, passages.map(({ line }) => line), passages.map(({ content }) => content), vectors.map(vectorLiteral)],
  );
  return true;
}
