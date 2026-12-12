import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { d1DatabaseId } from "../cloudflare.config.ts";

const options = process.argv.slice(2);
if (options.some((option) => option !== "--local" && option !== "--dry-run")) {
  throw new Error("Supported migration options: --local and --dry-run.");
}

const root = join(import.meta.dirname, "..");
const result = spawnSync(process.execPath, [
  join(root, "node_modules/cf/bin/cf"),
  "d1", "migrations", "apply", d1DatabaseId, "--dir", "./migrations", ...options,
], { cwd: root, stdio: "inherit" });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
