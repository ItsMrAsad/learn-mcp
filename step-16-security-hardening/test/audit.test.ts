import { describe, expect, it } from "vitest";
import { READ_SCOPE } from "../src/scopes";
import { ELICITING, asOwner, callTool, isError, rpcAs, seedSales, signUp, tenantFor } from "./helpers";

type Row = { tool: string; outcome: string; user_id: string };

const auditRows = (orgId: string) =>
  asOwner((db) => db.query<Row>(
    `SELECT tool, outcome, user_id FROM audit_log WHERE org_id = $1 ORDER BY audit_id`, [orgId],
  )).then((r) => r.rows);

describe("R5: every change leaves an audit row, with no arguments", () => {
  it("records a successful change and no read", async () => {
    const owner = await signUp("Auditor");
    await seedSales(owner.orgId);
    const tenant = await tenantFor(owner.userId, owner.orgId);

    await callTool(tenant, "list_orders", { limit: 2 });
    expect(await auditRows(owner.orgId)).toHaveLength(0);

    const cleared = await callTool(tenant, "clear_draft", {});
    expect(isError(cleared)).toBe(false);
    const rows = await auditRows(owner.orgId);
    expect(rows).toEqual([{ tool: "clear_draft", outcome: "ok", user_id: owner.userId }]);
  });

  it("records a refused change, so a blocked attempt is visible too", async () => {
    const owner = await signUp("Refused");
    await seedSales(owner.orgId);
    const tenant = await tenantFor(owner.userId, owner.orgId);

    const refused = await rpcAs(tenant, "tools/call", { name: "clear_draft", arguments: {} }, "clear_draft", ELICITING, [READ_SCOPE]);
    expect(isError(refused)).toBe(true);
    const rows = await auditRows(owner.orgId);
    expect(rows.map((r) => r.outcome)).toEqual(["refused"]);
  });

  it("stores only the fixed columns, never the arguments or any personal detail", async () => {
    const owner = await signUp("Columns");
    await seedSales(owner.orgId);
    const columns = await asOwner((db) => db.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'audit_log' ORDER BY ordinal_position`,
    ));
    expect(columns.rows.map((c) => c.column_name)).toEqual(["org_id", "audit_id", "user_id", "tool", "outcome", "request_id", "created_at"]);
  });
});
