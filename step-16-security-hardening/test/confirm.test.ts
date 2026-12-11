import { describe, expect, it } from "vitest";
import { argsDigest, sealForTests } from "../src/confirm";
import { addMember, callTool, confirmedCall, ELICITING, isError, rpcAs, seedSales, signUp, tenantFor } from "./helpers";

// A company with an admin, and an ordinary member who can be removed.
async function companyWithMember() {
  const owner = await signUp("Owner");
  await seedSales(owner.orgId);
  const member = await signUp("Member");
  await addMember(owner.orgId, member.userId, "member");
  return {
    admin: await tenantFor(owner.userId, owner.orgId),
    memberEmail: member.email,
    memberUserId: member.userId,
    orgId: owner.orgId,
  };
}

// The first call: the tool asks the person and returns the seal.
async function ask(tenant: any, name: string, args: Record<string, unknown>): Promise<string> {
  const first = await rpcAs(tenant, "tools/call", { name, arguments: args }, name, ELICITING);
  expect(first.result.resultType).toBe("input_required");
  return first.result.requestState as string;
}

// The second call: the person's answer, with the seal from the first call.
const answer = (tenant: any, name: string, args: Record<string, unknown>, state: string, typed: string, action = "accept") =>
  rpcAs(tenant, "tools/call", {
    name,
    arguments: args,
    requestState: state,
    inputResponses: { confirm: action === "accept" ? { action, content: { typed } } : { action } },
  }, name, ELICITING);

async function stillMember(tenant: any, email: string): Promise<boolean> {
  const list = await callTool(tenant, "list_company_members", {});
  const members = list.result.structuredContent?.members ?? [];
  return members.some((m: { email: string }) => m.email === email);
}

describe("R1: destructive tools ask the person before they run", () => {
  it("the first call asks, and removes nobody", async () => {
    const c = await companyWithMember();
    await ask(c.admin, "remove_member", { email: c.memberEmail });
    expect(await stillMember(c.admin, c.memberEmail)).toBe(true);
  });

  it("removes the member only after the person types the email", async () => {
    const c = await companyWithMember();
    const done = await confirmedCall(c.admin, "remove_member", { email: c.memberEmail }, c.memberEmail);
    expect(isError(done)).toBe(false);
    expect(done.result.structuredContent).toEqual({ removed: true });
    expect(await stillMember(c.admin, c.memberEmail)).toBe(false);
  });

  it("refuses a wrong word and removes nobody", async () => {
    const c = await companyWithMember();
    const args = { email: c.memberEmail };
    const state = await ask(c.admin, "remove_member", args);
    const refused = await answer(c.admin, "remove_member", args, state, "yes please");
    expect(isError(refused)).toBe(true);
    expect(refused.result.content[0].text).toContain("Nothing was changed");
    expect(await stillMember(c.admin, c.memberEmail)).toBe(true);
  });

  it("refuses a declined question", async () => {
    const c = await companyWithMember();
    const args = { email: c.memberEmail };
    const state = await ask(c.admin, "remove_member", args);
    const refused = await answer(c.admin, "remove_member", args, state, "", "decline");
    expect(isError(refused)).toBe(true);
    expect(await stillMember(c.admin, c.memberEmail)).toBe(true);
  });

  it("refuses a confirmation given for one person when the call names another", async () => {
    const c = await companyWithMember();
    const other = await signUp("Other");
    await addMember(c.orgId, other.userId, "member");
    const state = await ask(c.admin, "remove_member", { email: c.memberEmail });
    // The seal is for the first member; the retry names the second one.
    const refused = await answer(c.admin, "remove_member", { email: other.email }, state, other.email);
    expect(isError(refused)).toBe(true);
    expect(await stillMember(c.admin, other.email)).toBe(true);
  });

  it("refuses a confirmation made by someone else", async () => {
    const c = await companyWithMember();
    const state = await ask(c.admin, "remove_member", { email: c.memberEmail });
    // A second admin of the same company replays the first admin's seal.
    const second = await signUp("Second");
    await addMember(c.orgId, second.userId, "admin");
    const secondTenant = await tenantFor(second.userId, c.orgId);
    const refused = await answer(secondTenant, "remove_member", { email: c.memberEmail }, state, c.memberEmail);
    expect(isError(refused)).toBe(true);
    expect(await stillMember(c.admin, c.memberEmail)).toBe(true);
  });

  it("refuses a seal that has been changed", async () => {
    const c = await companyWithMember();
    const args = { email: c.memberEmail };
    const state = await ask(c.admin, "remove_member", args);
    const tampered = state.slice(0, -2) + (state.endsWith("AA") ? "BB" : "AA");
    const refused = await answer(c.admin, "remove_member", args, tampered, c.memberEmail);
    expect(isError(refused)).toBe(true);
    expect(await stillMember(c.admin, c.memberEmail)).toBe(true);
  });

  it("refuses a seal that has expired", async () => {
    const c = await companyWithMember();
    const args = { email: c.memberEmail };
    const expired = await sealForTests({
      org: c.orgId, user: c.admin.userId, tool: "remove_member",
      args: await argsDigest(args), exp: Math.floor(Date.now() / 1000) - 60,
    });
    const refused = await answer(c.admin, "remove_member", args, expired, c.memberEmail);
    expect(isError(refused)).toBe(true);
    expect(refused.result.content[0].text).toContain("expired");
    expect(await stillMember(c.admin, c.memberEmail)).toBe(true);
  });

  it("a member who is not an admin is refused before the question is even asked", async () => {
    const c = await companyWithMember();
    const memberTenant = await tenantFor(c.memberUserId, c.orgId);
    const refused = await callTool(memberTenant, "approve_report", { run_id: 1 });
    expect(isError(refused)).toBe(true);
    expect(refused.result.resultType).not.toBe("input_required");
  });
});
