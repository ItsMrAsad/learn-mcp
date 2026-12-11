import { env } from "cloudflare:workers";
import { createEmailVerificationToken } from "better-auth/api";
import { afterAll, beforeAll, expect, it } from "vitest";
import { tenantKey } from "../../src/tenant";
import { withCompany, withoutCompany } from "../../src/db";
import { addMember, asOwner, callTool, confirmedCall, fetchWorker, isError, rpcAs, signUp, tenantFor } from "../helpers";
import { ELICITING } from "../helpers";
const ELICITING_CAPS = ELICITING;

type Account = Awaited<ReturnType<typeof signUp>>;
let shared: Account;
let dedicated: Account;
let teammate: Account;

beforeAll(async () => {
  shared = await signUp("Shared");
  dedicated = await signUp("Dedicated");
  teammate = await signUp("Teammate");
  await addMember(shared.orgId, teammate.userId, "member");
  await asOwner((db) => db.query("INSERT INTO tenants VALUES ($1, 'dedicated', 'HYPERDRIVE_ENTERPRISE_STEP_09')", [dedicated.orgId]));
});

afterAll(async () => {
  if (dedicated) await asOwner((db) => db.query("DELETE FROM tenants WHERE org_id = $1", [dedicated.orgId]));
});

const settings = { currency: "USD", fiscal_year_start: 7, sales_threshold: 2500.25 };

it("writes and caches settings separately, invalidates old values, and rejects cross-company input", async () => {
  const a = await tenantFor(shared.userId, shared.orgId);
  const b = await tenantFor(dedicated.userId, dedicated.orgId);
  const keyA = tenantKey(a, "settings");
  const keyB = tenantKey(b, "settings");
  expect(isError(await callTool(a, "update_company_settings", settings))).toBe(false);
  expect((await callTool(a, "get_company_settings", {})).result.structuredContent).toEqual(settings);
  expect(await env.SETTINGS_CACHE.get(keyA, "json")).toEqual(settings);
  expect((await callTool(b, "get_company_settings", {})).result.structuredContent.currency).toBe("PKR");
  const updated = { ...settings, currency: "EUR" };
  expect(isError(await callTool(a, "update_company_settings", updated))).toBe(false);
  expect(await env.SETTINGS_CACHE.get(keyA)).toBeNull();
  expect(await env.SETTINGS_CACHE.get(keyB, "json")).toMatchObject({ currency: "PKR" });
  expect((await callTool(a, "get_company_settings", {})).result.structuredContent).toEqual(updated);
  expect(isError(await callTool(a, "update_company_settings", { ...settings, org_id: b.orgId }))).toBe(true);
  expect(isError(await callTool(b, "update_company_settings", settings))).toBe(false);

  const sharedRows = await asOwner((db) => db.query("SELECT org_id FROM company_settings"));
  const dedicatedRows = await asOwner((db) => db.query("SELECT org_id FROM company_settings"), env.HYPERDRIVE_ENTERPRISE);
  expect(sharedRows.rows).toContainEqual({ org_id: a.orgId });
  expect(sharedRows.rows).not.toContainEqual({ org_id: b.orgId });
  expect(dedicatedRows.rows).toContainEqual({ org_id: b.orgId });
  expect(dedicatedRows.rows).not.toContainEqual({ org_id: a.orgId });
  expect((await withoutCompany((db) => db.query("SELECT org_id FROM company_settings"))).rows).toEqual([]);
  expect((await withCompany(teammate.orgId, (db) => db.query("SELECT org_id FROM company_settings"))).rows).toEqual([]);
});

it("refuses admin tools after demotion and stops a removed member at tenant resolution", async () => {
  const formerAdmin = await signUp("Former-admin");
  await addMember(shared.orgId, formerAdmin.userId, "admin");
  const previousContext = await tenantFor(formerAdmin.userId, shared.orgId);
  await env.DB.prepare("UPDATE member SET role = 'member' WHERE userId = ? AND organizationId = ?")
    .bind(formerAdmin.userId, shared.orgId).run();
  for (const [tool, input] of [
    ["update_company_settings", settings],
    ["invite_member", { email: "someone@example.com" }],
    ["remove_member", { email: teammate.email }],
  ] as const) {
    const result = await callTool(previousContext, tool, input);
    expect(result.result.content[0].text).toContain("Forbidden (403)");
  }
  const admin = await tenantFor(shared.userId, shared.orgId);
  // The first call only asks the person; nobody is removed yet.
  const preview = await rpcAs(admin, "tools/call", { name: "remove_member", arguments: { email: formerAdmin.email } }, "remove_member", ELICITING_CAPS);
  expect(preview.result.resultType).toBe("input_required");
  expect(await tenantFor(formerAdmin.userId, shared.orgId)).toMatchObject({ role: "member" });
  expect((await confirmedCall(admin, "remove_member", { email: formerAdmin.email }, formerAdmin.email)).result.structuredContent).toEqual({ removed: true });
  await expect(tenantFor(formerAdmin.userId, shared.orgId)).rejects.toMatchObject({ status: 403 });
  expect(isError(await confirmedCall(admin, "remove_member", { email: dedicated.email }, dedicated.email))).toBe(true);
});

async function signInCookie(email: string): Promise<string> {
  const res = await fetchWorker("http://localhost/api/auth/sign-in/email", {
    method: "POST", headers: { "content-type": "application/json", origin: "http://localhost" },
    body: JSON.stringify({ email, password: "correct-horse-battery" }),
  });
  expect(res.status).toBe(200);
  const cookie = res.headers.getSetCookie().find((value) => value.includes("session_token="));
  expect(cookie).toBeDefined();
  return cookie!.split(";", 1)[0];
}

function accept(invitationId: string, cookie: string) {
  return fetchWorker("http://localhost/api/auth/organization/accept-invitation", {
    method: "POST", headers: { "content-type": "application/json", origin: "http://localhost", cookie },
    body: JSON.stringify({ invitationId }),
  });
}

it("accepts an invitation only from the intended verified account and makes its company selectable", async () => {
  const invited = await signUp("Invitee");
  const another = await signUp("Someone-else");
  const admin = await tenantFor(dedicated.userId, dedicated.orgId);
  const invite = await callTool(admin, "invite_member", { email: invited.email });
  const link = new URL(invite.result.structuredContent.invitation_url);
  const id = new URLSearchParams(link.hash.slice(1)).get("invitation")!;
  expect(link.pathname).toBe("/accept-invitation");
  expect((await accept(id, await signInCookie(another.email))).status).toBe(403);
  expect((await accept(id, await signInCookie(invited.email))).status).toBe(403);
  const token = await createEmailVerificationToken(env.BETTER_AUTH_SECRET, invited.email);
  const verified = await fetchWorker(`http://localhost/api/auth/verify-email?token=${encodeURIComponent(token)}`);
  expect(verified.status).toBe(200);
  const cookie = await signInCookie(invited.email);
  expect((await accept(id, cookie)).status).toBe(200);
  expect((await accept(id, cookie)).status).toBe(400);
  const member = await tenantFor(invited.userId, dedicated.orgId);
  expect(member).toMatchObject({ tier: "dedicated", role: "member" });
  const list = (await callTool(member, "list_my_companies", {})).result.structuredContent.companies;
  expect(list).toEqual([
    { name: "Dedicated's company", current: true }, { name: "Invitee's company", current: false },
  ]);
  const denied = await callTool(member, "update_company_settings", settings);
  expect(denied.result.content[0].text).toContain("Forbidden (403)");
});

it("does not serve a guessed resource or prompt from another company", async () => {
  const member = await tenantFor(teammate.userId, shared.orgId);
  expect(isError(await rpcAs(member, "resources/read", { uri: `stockroom://companies/${dedicated.orgId}/orders` }))).toBe(true);
  expect(isError(await rpcAs(member, "prompts/get", { name: "company_orders", arguments: {} }, "company_orders"))).toBe(true);
});
