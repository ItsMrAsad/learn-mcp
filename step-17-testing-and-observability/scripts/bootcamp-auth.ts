// Run on your own computer. The verification URL is private and expires in 15 minutes.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createEmailVerificationToken } from "better-auth/api";
import { z } from "zod";
import { betterAuthUrl } from "../cloudflare.config.ts";

const root = join(import.meta.dirname, "..");
const local = readFileSync(join(root, ".dev.vars"), "utf8");
const secret = local.match(/^\s*BETTER_AUTH_SECRET\s*=([^\r\n]+)$/m)?.[1]?.trim();
if (!secret || secret.length < 32 || secret.startsWith("replace-")) {
  throw new Error("Set a fresh BETTER_AUTH_SECRET in the git-ignored .dev.vars file first.");
}

switch (process.argv[2]) {
  case "verify-link": {
    const email = z.email().parse(process.argv[3]?.trim().toLowerCase());
    const url = new URL("/api/auth/verify-email", betterAuthUrl);
    url.searchParams.set("token", await createEmailVerificationToken(secret, email, undefined, 15 * 60));
    console.log("Send this short-lived verification link privately to the intended mailbox. Keep it out of chat and screenshots.");
    console.log(url.href);
    break;
  }
  default:
    throw new Error("Use npm run auth:verify-link -- your-test-email@example.com.");
}
