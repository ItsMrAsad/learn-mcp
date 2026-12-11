import { z } from "zod";

export const embeddingModel = "@cf/baai/bge-m3";
export type Embed = (texts: string[]) => Promise<number[][]>;

const DenseVector = z.array(z.number()).length(1_024).refine(
  (vector) => vector.some((value) => Math.abs(value) >= 1e-30) &&
    vector.every((value) => Math.abs(value) <= 1e30),
);
const EmbeddingResponse = z.object({ data: z.array(DenseVector) });

export function readEmbeddings(response: unknown, count: number): number[][] {
  const parsed = EmbeddingResponse.safeParse(response);
  if (!parsed.success || parsed.data.data.length !== count) {
    throw new Error("Workers AI returned an invalid batch of 1,024-dimensional embeddings.");
  }
  return parsed.data.data;
}

export const vectorLiteral = (vector: number[]) => JSON.stringify(vector);
