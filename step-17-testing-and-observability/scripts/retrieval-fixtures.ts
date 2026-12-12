import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import questionSet from "../evals/retrieval.json" with { type: "json" };

export const companyTier = z.enum(["shared", "enterprise"]);
export type CompanyTier = z.infer<typeof companyTier>;
export const fixtureDocument = "Sales policy";

export function policyBody(company: CompanyTier) {
  return readFileSync(join(import.meta.dirname, `../evals/${company}-policy.txt`), "utf8").trim();
}

export function retrievalCases() {
  return z.array(z.object({
    company: companyTier,
    question: z.string().min(1),
    expected: z.union([z.literal("abstain"), z.object({ document: z.string(), line: z.number().int().positive() })]),
  })).length(12).parse(questionSet);
}
