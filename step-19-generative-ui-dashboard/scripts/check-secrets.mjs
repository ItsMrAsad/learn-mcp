// Scans the step's own files for secrets that should never be in a repo (step 16, R8).
// It prints file and line only, never the matching text. Git-ignored local files
// (.dev.vars, .cloudflare, node_modules) are skipped, because they never leave the machine.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = process.cwd();
const SKIP = new Set(["node_modules", ".cloudflare", ".wrangler", "dist", ".git"]);
// .env.owner holds the owner's Neon connection string for local migrations. It is git-ignored
// (.gitignore: .env.*), so it never reaches the repo or CI, the same as .dev.vars.
const SKIP_FILES = new Set([".dev.vars", ".env.owner", "package-lock.json"]);
const PATTERNS = [
  { name: "database URL with a password", re: /postgres(ql)?:\/\/[^\s:/]+:[^\s@]+@/i },
  { name: "private key block", re: /-----BEGIN (RSA |EC |OPENSSH |)PRIVATE KEY-----/ },
  { name: "secret assigned a long value", re: /\b(SECRET|PASSWORD|TOKEN|API_KEY|CONFIRM_KEY)\b\s*[:=]\s*["']?[A-Za-z0-9+/_-]{32,}/ },
];

function* files(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name) || SKIP_FILES.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) yield* files(full);
    else yield full;
  }
}

// Two kinds of line are expected and not real secrets: placeholders in the example
// file (they say "replace" or show "....") and the throwaway password of the local
// test database, which listens only on 127.0.0.1 and holds no data.
const EXPECTED = /replace-with|\.\.\.\.|127\.0\.0\.1|<[a-z-]+>/;

let findings = 0;
for (const file of files(root)) {
  if (statSync(file).size > 512 * 1024) continue;
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  lines.forEach((line, i) => {
    if (EXPECTED.test(line)) return;
    for (const { name, re } of PATTERNS) {
      if (re.test(line)) {
        findings++;
        console.log(`${relative(root, file)}:${i + 1}: looks like a ${name}`);
      }
    }
  });
}
if (findings > 0) {
  console.error(`\n${findings} possible secret(s) found. Move the value to .dev.vars or a Worker secret, then rotate it.`);
  process.exit(1);
}
console.log("No secrets found in the step's files.");
