import type { ServerContext } from "@modelcontextprotocol/server";
import { forTenant } from "./db";
import { getTenant } from "./tenant";

// Writes one audit row for a change. It records who (an ID, never an email),
// which tool, the outcome and the request. It never records the arguments.
// A failed audit write is logged, but it does not fail the person's call:
// the change itself has already been decided by then.
export async function recordAudit(ctx: ServerContext, tool: string, outcome: "ok" | "error" | "refused"): Promise<void> {
  const tenant = getTenant(ctx);
  try {
    await forTenant(ctx, (db) =>
      db.query(
        `INSERT INTO audit_log (org_id, user_id, tool, outcome, request_id) VALUES ($1, $2, $3, $4, $5)`,
        [tenant.orgId, tenant.userId, tool, outcome, tenant.requestId ?? null],
      ),
    );
  } catch {
    console.error("Audit write failed", { tool, company: tenant.orgId });
  }
}
