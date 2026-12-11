// Confirmations for destructive tools (step 16, risk R1).
//
// A tool like remove_member must not run because the model says so. The first
// call returns input_required with a form: the person types a word to confirm
// (the email, or REPLACE, APPROVE and so on). The retry carries the answer and
// the sealed requestState; the server checks the seal, and that it was made for
// this company, this person, this tool and these exact arguments, and that it
// has not expired. Only then does the tool run.
import { inputRequired, inputResponse, type ServerContext } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { getTenant, type Tenant } from "./tenant";

const CONFIRM_KEY = "confirm";
// A confirmation is good for five minutes. A retry after that starts again.
const LIFETIME_SECONDS = 300;
const encoder = new TextEncoder();

// The fields a seal is bound to. The arguments are stored as a digest, so the
// seal stays small and never carries the values themselves.
interface Seal {
  org: string;
  user: string;
  tool: string;
  args: string;
  exp: number;
}

const b64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const fromB64url = (text: string): Uint8Array => {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
};

// The key is a Worker secret (CONFIRM_KEY), never written into code.
async function signingKey(): Promise<CryptoKey> {
  const secret = (env as unknown as { CONFIRM_KEY?: string }).CONFIRM_KEY;
  if (!secret || secret.length < 32) throw new Error("CONFIRM_KEY is missing or too short");
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

// Arguments in a fixed order, without the answer fields, so the same call
// always gives the same digest.
function canonicalArgs(args: Record<string, unknown>): string {
  const keys = Object.keys(args).filter((k) => k !== "confirmed").sort();
  return JSON.stringify(keys.map((k) => [k, args[k]]));
}

export async function argsDigest(args: Record<string, unknown>): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", encoder.encode(canonicalArgs(args)));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function seal(data: Seal): Promise<string> {
  const body = b64url(encoder.encode(JSON.stringify(data)));
  const signature = await crypto.subtle.sign("HMAC", await signingKey(), encoder.encode(body));
  return `${body}.${b64url(new Uint8Array(signature))}`;
}

// Returns the sealed data only if the signature is right. Anything else is undefined.
async function open(state: string): Promise<Seal | undefined> {
  const [body, signature] = state.split(".");
  if (!body || !signature) return undefined;
  const valid = await crypto.subtle.verify("HMAC", await signingKey(), fromB64url(signature), encoder.encode(body));
  if (!valid) return undefined;
  try {
    const data = JSON.parse(new TextDecoder().decode(fromB64url(body))) as Seal;
    return typeof data.exp === "number" ? data : undefined;
  } catch {
    return undefined;
  }
}

function bindingFor(tenant: Tenant, tool: string, digest: string): Omit<Seal, "exp"> {
  return { org: tenant.orgId, user: tenant.userId, tool, args: digest };
}

export interface ConfirmSpec {
  // The tool asking. The seal is bound to it.
  tool: string;
  // The arguments of this call. The seal is bound to them.
  args: Record<string, unknown>;
  // What the person is agreeing to, in plain words.
  message: string;
  // The exact word the person must type to agree.
  typeToConfirm: string;
}

// The result is returned as the tool result, so it takes any tool return type.
export type Gate = { ok: true } | { ok: false; result: any };

// Call at the top of a destructive tool. Returns { ok: true } only when the
// person has typed the right word and the seal matches this call.
export async function confirmGate(ctx: ServerContext, spec: ConfirmSpec): Promise<Gate> {
  const tenant = getTenant(ctx);
  const digest = await argsDigest(spec.args);
  const answer = inputResponse(ctx.mcpReq.inputResponses, CONFIRM_KEY);

  // First call: ask the person. The seal goes back with the question.
  if (answer.kind === "missing") {
    const state = await seal({ ...bindingFor(tenant, spec.tool, digest), exp: Math.floor(Date.now() / 1000) + LIFETIME_SECONDS });
    return {
      ok: false,
      result: inputRequired({
        inputRequests: {
          [CONFIRM_KEY]: inputRequired.elicit({
            message: `${spec.message}\n\nTo confirm, type ${spec.typeToConfirm} below.`,
            requestedSchema: z.object({
              typed: z.string().describe(`Type ${spec.typeToConfirm} to confirm`),
            }),
          }),
        },
        requestState: state,
      }),
    };
  }

  if (answer.kind !== "elicit" || answer.action !== "accept") {
    return { ok: false, result: refusal("Nothing was changed: the confirmation was cancelled.") };
  }

  // Retry: check the seal before trusting anything the client sent back.
  const raw = ctx.mcpReq.requestState<string>();
  const sealed = typeof raw === "string" ? await open(raw) : undefined;
  const now = Math.floor(Date.now() / 1000);
  const bound = !!sealed && sealed.org === tenant.orgId && sealed.user === tenant.userId
    && sealed.tool === spec.tool && sealed.args === digest;
  if (!sealed || !bound) return { ok: false, result: refusal("This confirmation does not match this request. Nothing was changed. Ask the person again.") };
  if (sealed.exp < now) return { ok: false, result: refusal("This confirmation has expired. Nothing was changed. Ask the person again.") };

  const typed = typeof answer.content?.typed === "string" ? answer.content.typed.trim() : "";
  if (typed !== spec.typeToConfirm) {
    return { ok: false, result: refusal(`The text typed was not ${spec.typeToConfirm}. Nothing was changed.`) };
  }
  return { ok: true };
}

function refusal(text: string) {
  return { isError: true, content: [{ type: "text" as const, text }] };
}

// For tests only: seals data with the real key, to check expiry and forgery handling.
export const sealForTests = seal;
