import { env } from "cloudflare:workers";
import { afterAll, expect, it } from "vitest";
import { tenantEnvelope, tenantKey, tenantObjectName } from "../../src/tenant";
import { TenantDatabaseUnavailable, withTenantTransaction } from "../../src/tenant-data";
import { addMember, asOwner, callTool, seedSales, signUp, tenantFor } from "../helpers";

let assignedCompany: string | undefined;

afterAll(async () => {
  if (assignedCompany) await asOwner((db) => db.query("DELETE FROM tenants WHERE org_id = $1", [assignedCompany]));
});

it("routes each selected company to its database and scopes tenant names", async () => {
  const standard = await signUp("Standard");
  const enterprise = await signUp("Enterprise");
  await addMember(enterprise.orgId, standard.userId, "member");
  await seedSales(standard.orgId);
  await asOwner(async (db) => {
    await db.query("INSERT INTO tenants VALUES ($1, 'dedicated', 'HYPERDRIVE_ENTERPRISE_STEP_09')", [enterprise.orgId]);
  });
  assignedCompany = enterprise.orgId;
  const standardTenant = await tenantFor(standard.userId, standard.orgId);
  const enterpriseTenant = await tenantFor(standard.userId, enterprise.orgId);
  expect(standardTenant.tier).toBe("shared");
  expect(enterpriseTenant).toMatchObject({ tier: "dedicated", role: "member" });
  expect((await callTool(standardTenant, "list_orders", { limit: 1 })).result.structuredContent.orders).toHaveLength(1);
  expect((await callTool(enterpriseTenant, "list_orders", { limit: 1 })).result.structuredContent.orders).toEqual([]);

  await asOwner((db) => db.query("SELECT staging.seed_company($1)", [enterprise.orgId]), env.HYPERDRIVE_ENTERPRISE);
  expect((await callTool(enterpriseTenant, "list_orders", { limit: 1 })).result.structuredContent.orders).toHaveLength(1);
  const sharedRows = await asOwner((db) => db.query("SELECT 1 FROM orders WHERE org_id = $1", [enterprise.orgId]));
  expect(sharedRows.rowCount).toBe(0);
  await expect(tenantFor(enterprise.userId, standard.orgId)).rejects.toMatchObject({ status: 403 });

  expect(tenantKey(enterpriseTenant, "settings")).toBe(`org:${enterprise.orgId}:settings`);
  expect(tenantObjectName(enterpriseTenant)).toBe(`org:${enterprise.orgId}:user:${standard.userId}`);
  expect(tenantEnvelope(enterpriseTenant, "example-request")).toEqual({
    orgId: enterprise.orgId, userId: standard.userId, requestId: "example-request",
  });
});

it("does not run a database callback when the selected binding is unavailable", async () => {
  let ran = false;
  await expect(withTenantTransaction(undefined, "dedicated-company", async () => { ran = true; }))
    .rejects.toBeInstanceOf(TenantDatabaseUnavailable);
  expect(ran).toBe(false);
});
