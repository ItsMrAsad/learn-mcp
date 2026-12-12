import { env, exports } from "cloudflare:workers";
import { Client } from "pg";
import { getAuth } from "../src/auth";
import { mcpHandler } from "../src/server";
import { type Tenant, resolveTenant, toAuthInfo } from "../src/tenant";
import { ALL_SCOPES } from "../src/scopes";

export const V = "2026-07-28";

export function fetchWorker(url: string, init?: RequestInit): Promise<Response> {
  const worker = exports.default;
  if (!worker) throw new Error("The Workers test runtime did not load the default entrypoint.");
  return worker.fetch(url, init);
}

let counter = 0;

/** Signs up a real user through Better Auth, which also creates their personal company. */
export async function signUp(name: string): Promise<{ userId: string; orgId: string; email: string }> {
  counter += 1;
  const email = `${name.toLowerCase()}-${counter}-${crypto.randomUUID().slice(0, 8)}@example.com`;
  const result = await getAuth().api.signUpEmail({ body: { name, email, password: "correct-horse-battery" } });
  const userId = result.user.id;
  const row = await env.DB.prepare(`SELECT organizationId FROM member WHERE userId = ?`)
    .bind(userId)
    .first<{ organizationId: string }>();
  return { userId, orgId: row!.organizationId, email };
}

/** Adds a user to a company with a role, as an admin invite would. */
export async function addMember(orgId: string, userId: string, role: "admin" | "member"): Promise<void> {
  await env.DB.prepare(`INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)`)
    .bind(crypto.randomUUID(), orgId, userId, role, new Date().toISOString())
    .run();
}

/** The tenant /mcp would build for a verified token carrying this user and company. */
export function tenantFor(userId: string, orgId: string): Promise<Tenant> {
  return resolveTenant({ sub: userId, org_id: orgId });
}

/**
 * Sends one MCP request as an already-verified user, the way /mcp does after
 * checking the token. (Getting a real token needs the browser sign-in flow;
 * the token check itself is tested separately in auth.test.ts.)
 */
export async function rpcAs(
  tenant: Tenant,
  method: string,
  params: Record<string, unknown>,
  name?: string,
  capabilities: Record<string, unknown> = {},
  // Step 16: the scopes the test connection holds. Default: everything, as a
  // person who approved every permission would have.
  scopes: readonly string[] = ALL_SCOPES,
): Promise<any> {
  const headers: Record<string, string> = {
    host: "localhost",
    "mcp-method": method,
    "mcp-protocol-version": V,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  if (name) headers["mcp-name"] = name;
  const request = new Request("http://localhost/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": V,
          "io.modelcontextprotocol/clientInfo": { name: "vitest", version: "1.0.0" },
          "io.modelcontextprotocol/clientCapabilities": capabilities,
        },
      },
    }),
  });
  const res = await mcpHandler.fetch(request, {
    authInfo: { ...toAuthInfo("test-token", { sub: tenant.userId, org_id: tenant.orgId }, tenant), scopes: [...scopes] },
  });
  const text = await res.text();
  const json = text.trimStart().startsWith("{")
    ? text
    : text.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5)).join("");
  return JSON.parse(json);
}

// A client that can show a form to the person (elicitation), as Claude and ChatGPT do.
export const ELICITING = { elicitation: { form: {} } };

const callToolRaw = (tenant: Tenant, name: string, args: Record<string, unknown>) =>
  rpcAs(tenant, "tools/call", { name, arguments: args }, name, ELICITING);

// The word a person types for each destructive tool. Tests answer the question the
// way a person would, so they still exercise the real confirmation path.
const CONFIRM_WORD: Record<string, (args: Record<string, unknown>) => string> = {
  approve_report: () => "APPROVE",
  bulk_import_orders: () => "IMPORT",
  clear_draft: () => "CLEAR",
  remove_member: (args) => String(args.email),
  update_company_playbook: () => "REPLACE",
  update_company_settings: () => "SAVE",
};

export const callTool = (tenant: Tenant, name: string, args: Record<string, unknown>) => {
  const word = CONFIRM_WORD[name];
  return word ? confirmedCall(tenant, name, args, word(args)) : callToolRaw(tenant, name, args);
};

// Step 16, R1: a destructive tool first asks the person (input_required). This
// answers that question with the typed word, the way the client would, and
// returns the tool's final result.
export async function confirmedCall(tenant: Tenant, name: string, args: Record<string, unknown>, typed: string) {
  const first = await callToolRaw(tenant, name, args);
  if (first.result?.resultType !== "input_required") return first;
  return rpcAs(tenant, "tools/call", {
    name,
    arguments: args,
    requestState: first.result.requestState,
    inputResponses: { confirm: { action: "accept", content: { typed } } },
  }, name, ELICITING);
}

export const isError = (body: any) => body.result?.isError === true || Boolean(body.error);

/**
 * Runs `fn` as the database OWNER, the way the migration and seed scripts do.
 * The test Postgres (PGlite) has one shared session, set to stockroom_app by
 * test/postgres.global.ts, so the Worker's queries run under row-level
 * security exactly as on Neon. Owner work switches back to the superuser for
 * one transaction only (SET LOCAL), which also bypasses RLS.
 */
export async function asOwner<T>(fn: (db: Client) => Promise<T>, binding = env.HYPERDRIVE): Promise<T> {
  const db = new Client({ connectionString: binding.connectionString });
  db.on("error", () => {});
  await db.connect();
  try {
    await db.query("BEGIN");
    await db.query("SET LOCAL ROLE postgres");
    const result = await fn(db);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await db.end().catch(() => {});
  }
}

/** Gives a company the demo sales data, like scripts/seed-company.ts does. */
export async function seedSales(orgId: string): Promise<void> {
  await asOwner((db) => db.query(`SELECT staging.seed_company($1)`, [orgId]));
}
