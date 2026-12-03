import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { TenantError } from "../src/tenant";
import { addMember, callTool, isError, rpcAs, signUp, tenantFor } from "./helpers";

describe("each user sees only their own notes", () => {
  it("doesn't let one user list, read or delete another user's note, even with its id", async () => {
    const asad = await signUp("Asad");
    const bilal = await signUp("Bilal");
    const asadT = await tenantFor(asad.userId, asad.orgId);
    const bilalT = await tenantFor(bilal.userId, bilal.orgId);

    const note = (await callTool(asadT, "create_note", { title: "Asad's secret", body: "Only for Asad." })).result
      .structuredContent;

    expect((await callTool(bilalT, "list_notes", {})).result.structuredContent.notes).toHaveLength(0);
    expect(isError(await callTool(bilalT, "get_note", { id: note.id }))).toBe(true);
    expect(isError(await callTool(bilalT, "delete_note", { id: note.id }))).toBe(true);
    const uri = `note://${note.id}`;
    expect(isError(await rpcAs(bilalT, "resources/read", { uri }, uri))).toBe(true);
    expect((await rpcAs(bilalT, "resources/list", {})).result.resources).toHaveLength(0);

    // Asad still has it: Bilal's delete didn't touch it.
    expect((await callTool(asadT, "get_note", { id: note.id })).result.structuredContent.body).toBe("Only for Asad.");
  });

  it("keeps two people in the SAME company apart too", async () => {
    const owner = await signUp("Owner");
    const staff = await signUp("Staff");
    await addMember(owner.orgId, staff.userId, "member");
    const ownerT = await tenantFor(owner.userId, owner.orgId);
    const staffT = await tenantFor(staff.userId, owner.orgId);

    await callTool(ownerT, "create_note", { title: "Owner's note", body: "x" });
    expect((await callTool(staffT, "list_notes", {})).result.structuredContent.notes).toHaveLength(0);
  });

  it("stores notes under org:<orgId>:user:<userId>:note:<noteId>", async () => {
    const u = await signUp("Keys");
    const t = await tenantFor(u.userId, u.orgId);
    const note = (await callTool(t, "create_note", { title: "k", body: "k" })).result.structuredContent;
    expect(await env.NOTES.get(`org:${u.orgId}:user:${u.userId}:note:${note.id}`)).not.toBeNull();
  });
});

describe("the company comes from the token, and membership is checked every time", () => {
  it("refuses a company the user doesn't belong to", async () => {
    const asad = await signUp("Asad");
    const other = await signUp("Other");
    await expect(tenantFor(asad.userId, other.orgId)).rejects.toThrow(TenantError);
  });

  it("refuses a token without a company", async () => {
    const asad = await signUp("Asad");
    await expect(tenantFor(asad.userId, "")).rejects.toThrow(TenantError);
  });

  it("stops a removed member on their next call", async () => {
    const owner = await signUp("Owner");
    const staff = await signUp("Staff");
    await addMember(owner.orgId, staff.userId, "member");
    await expect(tenantFor(staff.userId, owner.orgId)).resolves.toMatchObject({ role: "member" });

    await env.DB.prepare(`DELETE FROM member WHERE userId = ? AND organizationId = ?`)
      .bind(staff.userId, owner.orgId)
      .run();
    await expect(tenantFor(staff.userId, owner.orgId)).rejects.toThrow(/no longer a member/);
  });
});

describe("list_company_members is admin-only", () => {
  it("lets an admin list their company's members, and only theirs", async () => {
    const owner = await signUp("Owner");
    const staff = await signUp("Staff");
    const stranger = await signUp("Stranger");
    await addMember(owner.orgId, staff.userId, "member");

    const body = await callTool(await tenantFor(owner.userId, owner.orgId), "list_company_members", {});
    const emails = body.result.structuredContent.members.map((m: any) => m.email);
    expect(emails).toHaveLength(2);
    const strangerEmail = (await env.DB.prepare(`SELECT email FROM user WHERE id = ?`).bind(stranger.userId).first<{ email: string }>())!.email;
    expect(emails).not.toContain(strangerEmail);
  });

  it("refuses a member with a clear 403-style error", async () => {
    const owner = await signUp("Owner");
    const staff = await signUp("Staff");
    await addMember(owner.orgId, staff.userId, "member");

    const body = await callTool(await tenantFor(staff.userId, owner.orgId), "list_company_members", {});
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain("403");
  });

  it("takes a demotion into account on the very next call", async () => {
    const owner = await signUp("Owner");
    const admin2 = await signUp("Admin2");
    await addMember(owner.orgId, admin2.userId, "admin");
    expect(isError(await callTool(await tenantFor(admin2.userId, owner.orgId), "list_company_members", {}))).toBe(false);

    await env.DB.prepare(`UPDATE member SET role = 'member' WHERE userId = ? AND organizationId = ?`)
      .bind(admin2.userId, owner.orgId)
      .run();
    expect(isError(await callTool(await tenantFor(admin2.userId, owner.orgId), "list_company_members", {}))).toBe(true);
  });
});
