import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { z } from "zod";
import { embeddingModel, readEmbeddings, type Embed } from "../src/embeddings.ts";

export function workersAiEmbedder(): Embed {
  let file: NodeJS.Dict<string> = {};
  try {
    file = parseEnv(readFileSync(join(import.meta.dirname, "../.env.embeddings"), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const accountId = process.env.WORKERS_AI_ACCOUNT_ID ?? file.WORKERS_AI_ACCOUNT_ID;
  const token = process.env.WORKERS_AI_API_TOKEN ?? file.WORKERS_AI_API_TOKEN;
  if (!accountId && !token) {
    const root = join(import.meta.dirname, "..");
    const cli = join(root, "node_modules/cf/bin/cf");
    return async (texts) => {
      const raw = execFileSync(process.execPath, [
        cli, "ai", "run", embeddingModel, "--body", JSON.stringify({ text: texts }),
      ], { cwd: root, encoding: "utf8", maxBuffer: 8 * 1024 * 1024, timeout: 45_000 });
      const response = z.object({ result: z.unknown().optional() }).loose().parse(JSON.parse(raw));
      return readEmbeddings(response.result ?? response, texts.length);
    };
  }
  const account = z.string().regex(/^[a-f0-9]{32}$/i).safeParse(accountId);
  if (!account.success || !token) {
    throw new Error("Set WORKERS_AI_ACCOUNT_ID and WORKERS_AI_API_TOKEN in the ignored .env.embeddings file.");
  }
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${account.data}/ai/run/${embeddingModel}`;
  return async (texts) => {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text: texts }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`Workers AI returned HTTP ${response.status}.`);
    const { result } = z.object({ success: z.literal(true), result: z.unknown() }).parse(await response.json());
    return readEmbeddings(result, texts.length);
  };
}
