// Run on your own computer. The verification URL is private and expires in 15 minutes.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createEmailVerificationToken } from "better-auth/api";
import { z } from "zod";

const root = join(import.meta.dirname, "..");
const local = readFileSync(join(root, ".dev.vars"), "utf8");
const secret = local.match(/^\s*BETTER_AUTH_SECRET\s*=([^\r\n]+)$/m)?.[1]?.trim();
if (!secret || secret.length < 32 || secret.startsWith("replace-")) {
  throw new Error("Set a fresh BETTER_AUTH_SECRET in the git-ignored .dev.vars file first.");
}

switch (process.argv[2]) {
  case "upload":
    execFileSync(process.execPath, [join(root, "node_modules/wrangler/bin/wrangler.js"), "secret", "put", "BETTER_AUTH_SECRET"], {
      cwd: root, input: `${secret}\n`, stdio: ["pipe", "inherit", "inherit"],
    });
    break;
  case "verify-link": {
    const email = z.email().parse(process.argv[3]?.trim().toLowerCase());
    const config = readFileSync(join(root, "wrangler.jsonc"), "utf8");
    const address = config.match(/"BETTER_AUTH_URL"\s*:\s*"(https:\/\/[^"\s]+)"/)?.[1];
    if (!address) throw new Error("Set the deployed HTTPS BETTER_AUTH_URL in wrangler.jsonc first.");
    const url = new URL("/api/auth/verify-email", address);
    url.searchParams.set("token", await createEmailVerificationToken(secret, email, undefined, 15 * 60));
    console.log("Send this short-lived verification link privately to the intended mailbox. Keep it out of chat and screenshots.");
    console.log(url.href);
    break;
  }
  default:
    throw new Error("Use npm run auth:publish-secret or npm run auth:verify-link -- your-test-email@example.com.");
}
