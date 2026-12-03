import { env } from "cloudflare:workers";
import type { AuthInfo, ServerContext } from "@modelcontextprotocol/server";
import type { JWTPayload } from "jose";

export type Role = "admin" | "member";

// Who is calling, resolved once per request. Tools get it from here and
// never from their own arguments.
export interface Tenant {
  userId: string;
  orgId: string;
  role: Role;
}

export class TenantError extends Error {
  constructor(
    message: string,
    readonly status: 401 | 403,
  ) {
    super(message);
  }
}

/**
 * Turns a verified access token into a Tenant.
 * - userId comes from the token's subject;
 * - orgId is the company chosen when the user connected, carried in the token;
 * - role is looked up in the member table NOW, on every request, so a user
 *   removed from the company or demoted loses the rights on the next call.
 */
export async function resolveTenant(claims: JWTPayload): Promise<Tenant> {
  const userId = typeof claims.sub === "string" ? claims.sub : "";
  const orgId = typeof claims.org_id === "string" ? claims.org_id : "";
  if (!userId || !orgId) {
    throw new TenantError("This token has no user or company. Reconnect Stockroom to sign in again.", 401);
  }

  const row = await env.DB.prepare(`SELECT role FROM member WHERE userId = ? AND organizationId = ?`)
    .bind(userId, orgId)
    .first<{ role: string }>();
  if (!row) {
    throw new TenantError("You are no longer a member of this company. Reconnect Stockroom and choose another company.", 403);
  }

  // Better Auth stores several roles as "admin,member"; anything with admin (or
  // owner) is an admin here, everything else is a member.
  const roles = row.role.split(",").map((r) => r.trim());
  const role: Role = roles.includes("admin") || roles.includes("owner") ? "admin" : "member";
  return { userId, orgId, role };
}

/** Packs the tenant into the auth info the MCP handler passes to every tool. */
export function toAuthInfo(token: string, claims: JWTPayload, tenant: Tenant): AuthInfo {
  return {
    token,
    clientId: typeof claims.azp === "string" ? claims.azp : typeof claims.client_id === "string" ? claims.client_id : "unknown",
    scopes: typeof claims.scope === "string" ? claims.scope.split(" ") : [],
    expiresAt: typeof claims.exp === "number" ? claims.exp : undefined,
    extra: { tenant },
  };
}

/** Reads the tenant inside a tool. Fails closed if it's missing. */
export function getTenant(ctx: ServerContext): Tenant {
  const tenant = ctx.http?.authInfo?.extra?.tenant as Tenant | undefined;
  if (!tenant) throw new TenantError("Not signed in.", 401);
  return tenant;
}

/** Every KV key starts with the company, then the user: org:<orgId>:user:<userId>:... */
export function tenantKey(tenant: Tenant, ...parts: string[]): string {
  return ["org", tenant.orgId, "user", tenant.userId, ...parts].join(":");
}
