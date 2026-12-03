import { describe, expect, it } from "vitest";
import { callTool, isError, rpcAs, signUp, tenantFor } from "./helpers";

async function me() {
  const u = await signUp("Rep");
  return tenantFor(u.userId, u.orgId);
}

describe("notes tools for a signed-in user", () => {
  it("creates, lists, filters, reads and deletes a note", async () => {
    const t = await me();
    const note = (await callTool(t, "create_note", { title: "Karachi Foods", body: "20 cartons.", tags: ["Follow-Up"] }))
      .result.structuredContent;
    expect(note.tags).toEqual(["follow-up"]);
    expect((await callTool(t, "list_notes", {})).result.structuredContent.notes.map((n: any) => n.id)).toContain(note.id);
    expect((await callTool(t, "list_notes", { tag: "follow-up" })).result.structuredContent.notes).toHaveLength(1);
    expect((await callTool(t, "get_note", { id: note.id })).result.structuredContent.body).toBe("20 cartons.");
    expect((await callTool(t, "delete_note", { id: note.id })).result.structuredContent).toEqual({ deleted: true, id: note.id });
    expect(isError(await callTool(t, "get_note", { id: note.id }))).toBe(true);
  });

  it("rejects bad input", async () => {
    const t = await me();
    expect(isError(await callTool(t, "create_note", { title: "", body: "x" }))).toBe(true);
    expect(isError(await callTool(t, "create_note", { title: "t", body: "x".repeat(5001) }))).toBe(true);
    expect(isError(await callTool(t, "get_note", { id: "not-an-id" }))).toBe(true);
  });

  it("serves the user's notes as resources and offers the summarize_notes prompt", async () => {
    const t = await me();
    const note = (await callTool(t, "create_note", { title: "Lahore Traders", body: "Price list by Friday." })).result
      .structuredContent;
    const uri = `note://${note.id}`;
    expect((await rpcAs(t, "resources/list", {})).result.resources.map((r: any) => r.uri)).toEqual([uri]);
    expect((await rpcAs(t, "resources/read", { uri }, uri)).result.contents[0].text).toContain("Price list by Friday.");
    const prompt = await rpcAs(t, "prompts/get", { name: "summarize_notes", arguments: { tag: "follow-up" } }, "summarize_notes");
    expect(prompt.result.messages[0].content.text).toContain('list_notes with tag "follow-up"');
  });

  it("lists the admin-only tool alongside the notes tools", async () => {
    const t = await me();
    const tools = (await rpcAs(t, "tools/list", {})).result.tools.map((x: any) => x.name).sort();
    expect(tools).toEqual(["create_note", "delete_note", "get_note", "list_company_members", "list_notes"]);
  });
});
