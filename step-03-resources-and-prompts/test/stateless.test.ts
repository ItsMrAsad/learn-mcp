import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const PROTOCOL_VERSION = "2026-07-28";

// One MCP tools/call request, shaped the 2026-07-28 way: no session and no
// handshake, so the protocol version travels with the request itself.
async function call(name: string, args: Record<string, unknown>, id = 1): Promise<any> {
  const res = await exports.default.fetch("http://localhost/mcp", {
    method: "POST",
    headers: {
      // The handler refuses a request without a Host it trusts (DNS-rebinding protection).
      host: "localhost",
      // 2026-07-28 repeats the method and tool name in headers, and the server
      // checks they match the body.
      "mcp-method": "tools/call",
      "mcp-name": name,
      "mcp-protocol-version": PROTOCOL_VERSION,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: {
        name,
        arguments: args,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
          "io.modelcontextprotocol/clientInfo": { name: "vitest", version: "1.0.0" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
  expect(res.status).toBe(200);
  // The response may be plain JSON or a one-event SSE stream; read either.
  const text = await res.text();
  const json = text.trimStart().startsWith("{")
    ? text
    : text
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5))
        .join("");
  return JSON.parse(json);
}

const isError = (body: any) => body.result?.isError === true || Boolean(body.error);

describe("notes tools", () => {
  it("creates, lists, reads and deletes a note, all stored in KV", async () => {
    const created = await call("create_note", {
      title: "Call with Karachi Foods",
      body: "They want 20 cartons next month.",
      tags: ["karachi-foods", "Follow-Up"],
    });
    const note = created.result.structuredContent;
    expect(note.id).toMatch(/^note_[a-z0-9]{12}$/);
    // Tags are cleaned up to lowercase.
    expect(note.tags).toEqual(["karachi-foods", "follow-up"]);

    // A separate request (and so a separate server) still finds it: the data
    // lives in KV, not in memory.
    const listed = await call("list_notes", {});
    expect(listed.result.structuredContent.notes.map((n: any) => n.id)).toContain(note.id);

    const byTag = await call("list_notes", { tag: "follow-up" });
    expect(byTag.result.structuredContent.notes).toHaveLength(1);
    const otherTag = await call("list_notes", { tag: "lahore" });
    expect(otherTag.result.structuredContent.notes).toHaveLength(0);

    const read = await call("get_note", { id: note.id });
    expect(read.result.structuredContent.body).toBe("They want 20 cartons next month.");

    const deleted = await call("delete_note", { id: note.id });
    expect(deleted.result.structuredContent).toEqual({ deleted: true, id: note.id });

    const gone = await call("get_note", { id: note.id });
    expect(gone.result.isError).toBe(true);
  });

  it("returns a recoverable error for an unknown note", async () => {
    const body = await call("get_note", { id: "note_aaaaaaaaaaaa" });
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain("Call list_notes");

    const del = await call("delete_note", { id: "note_aaaaaaaaaaaa" });
    expect(del.result.isError).toBe(true);
  });

  it("rejects bad input", async () => {
    expect(isError(await call("create_note", { title: "", body: "x" }))).toBe(true);
    expect(isError(await call("create_note", { title: "t", body: "x".repeat(5001) }))).toBe(true);
    expect(isError(await call("create_note", { title: "t", body: "x", tags: ["a", "b", "c", "d", "e", "f"] }))).toBe(true);
    expect(isError(await call("get_note", { id: "not-an-id" }))).toBe(true);
    expect(isError(await call("list_notes", { limit: 500 }))).toBe(true);
  });

  it("keeps 20 concurrent creates apart", async () => {
    const titles = Array.from({ length: 20 }, (_, i) => `Note ${i}`);
    const results = await Promise.all(titles.map((title, i) => call("create_note", { title, body: `Body ${i}` }, i + 1)));
    const ids = new Set<string>();
    for (const [i, body] of results.entries()) {
      expect(body.id).toBe(i + 1);
      expect(body.result.structuredContent.title).toBe(titles[i]);
      ids.add(body.result.structuredContent.id);
    }
    expect(ids.size).toBe(20);
  });

  it("marks the read tools read-only and delete_note destructive", async () => {
    const res = await exports.default.fetch("http://localhost/mcp", {
      method: "POST",
      headers: {
        host: "localhost",
        "mcp-method": "tools/list",
        "mcp-protocol-version": PROTOCOL_VERSION,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: { _meta: { "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION, "io.modelcontextprotocol/clientCapabilities": {} } },
      }),
    });
    const text = await res.text();
    const body = JSON.parse(text.trimStart().startsWith("{") ? text : text.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5)).join(""));
    const tools = Object.fromEntries(body.result.tools.map((t: any) => [t.name, t]));
    expect(Object.keys(tools).sort()).toEqual(["create_note", "delete_note", "get_note", "list_notes"]);
    expect(tools.list_notes.annotations.readOnlyHint).toBe(true);
    expect(tools.get_note.annotations.readOnlyHint).toBe(true);
    expect(tools.delete_note.annotations.destructiveHint).toBe(true);
    // The deliberately bad tool must never be exposed.
    expect(tools.notes).toBeUndefined();
  });
});
