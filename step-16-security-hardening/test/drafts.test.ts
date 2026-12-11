import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { exports as workerExports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { UserState } from "../src/user-state";
import { DRAFT_TTL_MS, MAX_WRITES_PER_MINUTE } from "../src/user-state";
import { tenantObjectName, type Tenant } from "../src/tenant";
import { addMember, asOwner, callTool, isError, seedSales, signUp, tenantFor } from "./helpers";

// The test's view of the same object the tools use.
function stubFor(tenant: Tenant) {
  const namespace = workerExports.UserState as unknown as DurableObjectNamespace<UserState>;
  return namespace.get(namespace.idFromName(tenantObjectName(tenant)));
}

async function companyWithSales() {
  const u = await signUp("Clerk");
  await seedSales(u.orgId);
  const tenant = await tenantFor(u.userId, u.orgId);
  const { rows } = await asOwner((db) =>
    db.query<{ customer_id: number; product_id: number }>(
      `SELECT (SELECT customer_id FROM customers WHERE org_id = $1 ORDER BY customer_id LIMIT 1)::int AS customer_id,
              (SELECT product_id FROM products WHERE org_id = $1 ORDER BY product_id LIMIT 1)::int AS product_id`,
      [u.orgId],
    ),
  );
  return { ...u, tenant, customerId: rows[0].customer_id, productId: rows[0].product_id };
}

const structured = (body: any) => body.result.structuredContent;

describe("draft orders in UserState", () => {
  it("keeps a draft between calls, then submits it as one order and clears it", async () => {
    const { tenant, customerId, productId } = await companyWithSales();

    const first = await callTool(tenant, "add_to_draft", { customer_id: customerId, product_id: productId, quantity: 2 });
    expect(isError(first)).toBe(false);
    const again = await callTool(tenant, "add_to_draft", { customer_id: customerId, product_id: productId, quantity: 3 });
    expect(isError(again)).toBe(false);

    // Adding the same product again raises the quantity, it does not add a second line.
    const view = structured(await callTool(tenant, "view_draft", {}));
    expect(view.customer_id).toBe(customerId);
    expect(view.lines).toEqual([{ product_id: productId, quantity: 5 }]);

    const submitted = await callTool(tenant, "submit_draft", {});
    expect(isError(submitted)).toBe(false);
    expect(structured(submitted).lines[0]).toMatchObject({ product_id: productId, quantity: 5 });

    expect(structured(await callTool(tenant, "view_draft", {})).lines).toEqual([]);
    const empty = await callTool(tenant, "submit_draft", {});
    expect(isError(empty)).toBe(true);
  });

  it("never shares a draft between two users, even in the same company", async () => {
    const { tenant, orgId, customerId, productId } = await companyWithSales();
    const member = await signUp("Member");
    await addMember(orgId, member.userId, "member");
    const memberTenant = await tenantFor(member.userId, orgId);
    const outsider = await signUp("Outsider");
    const outsiderTenant = await tenantFor(outsider.userId, outsider.orgId);

    await callTool(tenant, "add_to_draft", { customer_id: customerId, product_id: productId, quantity: 1 });

    expect(structured(await callTool(memberTenant, "view_draft", {})).lines).toEqual([]);
    expect(structured(await callTool(outsiderTenant, "view_draft", {})).lines).toEqual([]);
    expect(tenantObjectName(tenant)).not.toBe(tenantObjectName(memberTenant));
  });

  it("gives two companies with the same user ID different objects", async () => {
    const { tenant } = await companyWithSales();
    const elsewhere = { ...tenant, orgId: "some-other-company" };
    expect(tenantObjectName(elsewhere)).not.toBe(tenantObjectName(tenant));
    expect(tenantObjectName(tenant)).toBe(`org:${encodeURIComponent(tenant.orgId)}:user:${encodeURIComponent(tenant.userId)}`);
  });

  it("refuses a second customer on the same draft, and keeps the first", async () => {
    const { tenant, customerId, productId } = await companyWithSales();
    await callTool(tenant, "add_to_draft", { customer_id: customerId, product_id: productId, quantity: 1 });
    const other = await callTool(tenant, "add_to_draft", { customer_id: customerId + 1, product_id: productId, quantity: 1 });
    expect(isError(other)).toBe(true);
    expect(structured(await callTool(tenant, "view_draft", {})).customer_id).toBe(customerId);
  });

  it("allows exactly the per-minute write limit, even with simultaneous calls", async () => {
    const { tenant, customerId, productId } = await companyWithSales();
    const calls = Array.from({ length: MAX_WRITES_PER_MINUTE + 5 }, () =>
      callTool(tenant, "add_to_draft", { customer_id: customerId, product_id: productId, quantity: 1 }),
    );
    const results = await Promise.all(calls);
    const refused = results.filter((r) => isError(r));
    expect(results.length - refused.length).toBe(MAX_WRITES_PER_MINUTE);
    expect(refused.length).toBe(5);
    expect(refused[0].result.content[0].text).toContain("Too many changes in the last minute");

    // Reading the draft is not limited, so the model can still check what it has.
    expect(isError(await callTool(tenant, "view_draft", {}))).toBe(false);
  });

  it("keeps an active draft when its alarm runs, and drops an idle one", async () => {
    const { tenant, customerId, productId } = await companyWithSales();
    await callTool(tenant, "add_to_draft", { customer_id: customerId, product_id: productId, quantity: 1 });
    const stub = stubFor(tenant);

    await runDurableObjectAlarm(stub);
    expect(structured(await callTool(tenant, "view_draft", {})).lines.length).toBe(1);

    // Make the draft look untouched for longer than a day, then let the alarm run.
    await runInDurableObject(stub, async (_instance, state) => {
      const draft = await state.storage.get<{ updated_at: number }>("draft");
      if (!draft) throw new Error("expected a draft");
      await state.storage.put("draft", { ...draft, updated_at: Date.now() - DRAFT_TTL_MS - 1000 });
    });
    await runDurableObjectAlarm(stub);
    expect(structured(await callTool(tenant, "view_draft", {})).lines).toEqual([]);
  });
});
