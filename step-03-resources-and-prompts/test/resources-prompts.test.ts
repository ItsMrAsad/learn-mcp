import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const V = "2026-07-28";

// One JSON-RPC request, shaped the 2026-07-28 way. resources/read and
// prompts/get must repeat the URI or prompt name in the Mcp-Name header.
function send(method: string, params: Record<string, unknown>, name?: string): Promise<Response> {
  const headers: Record<string, string> = {
    host: "localhost",
    "mcp-method": method,
    "mcp-protocol-version": V,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  if (name) headers["mcp-name"] = name;
  return exports.default.fetch("http://localhost/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": V,
          "io.modelcontextprotocol/clientInfo": { name: "vitest", version: "1.0.0" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
}

async function rpc(method: string, params: Record<string, unknown>, name?: string): Promise<any> {
  const text = await (await send(method, params, name)).text();
  const json = text.trimStart().startsWith("{")
    ? text
    : text.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5)).join("");
  return JSON.parse(json);
}

const createNote = (args: Record<string, unknown>) =>
  rpc("tools/call", { name: "create_note", arguments: args }, "create_note");

describe("notes as resources", () => {
  it("lists each note as a note://{id} resource and reads its text", async () => {
    const note = (await createNote({ title: "Lahore Traders", body: "Wants a price list by Friday.", tags: ["follow-up"] }))
      .result.structuredContent;
    const uri = `note://${note.id}`;

    const templates = await rpc("resources/templates/list", {});
    expect(templates.result.resourceTemplates[0].uriTemplate).toBe("note://{id}");

    const listed = await rpc("resources/list", {});
    const entry = listed.result.resources.find((r: any) => r.uri === uri);
    expect(entry.title).toBe("Lahore Traders");

    const read = await rpc("resources/read", { uri }, uri);
    expect(read.result.contents[0].uri).toBe(uri);
    expect(read.result.contents[0].text).toContain("Wants a price list by Friday.");
  });

  it("answers a missing note with a not-found error, not a crash", async () => {
    const uri = "note://note_aaaaaaaaaaaa";
    const read = await rpc("resources/read", { uri }, uri);
    expect(read.error.message).toContain("No note at");
  });
});

describe("summarize_notes prompt", () => {
  it("is listed with an optional tag argument", async () => {
    const list = await rpc("prompts/list", {});
    const prompt = list.result.prompts.find((p: any) => p.name === "summarize_notes");
    expect(prompt.arguments).toEqual([expect.objectContaining({ name: "tag", required: false })]);
  });

  it("tells the model to use the notes tools, for the tag it was given", async () => {
    const got = await rpc("prompts/get", { name: "summarize_notes", arguments: { tag: "follow-up" } }, "summarize_notes");
    const text: string = got.result.messages[0].content.text;
    expect(text).toContain('list_notes with tag "follow-up"');
    expect(text).toContain("get_note");
  });

  it("works without a tag", async () => {
    const got = await rpc("prompts/get", { name: "summarize_notes", arguments: {} }, "summarize_notes");
    expect(got.result.messages[0].content.text).not.toContain("tagged");
  });
});

describe("list-changed notification", () => {
  // The full round trip (listen stream open, then a note created by another
  // request, then the stream receives notifications/resources/list_changed) is
  // checked by hand with two curl commands against `npm run dev` (see NOTES.md).
  // The test runtime refuses to let one request write into another request's
  // stream ("Cannot perform I/O on behalf of a different request"), so here we
  // check the part that happens inside one request: the subscription opens
  // and the server confirms what it will send.
  it("opens a subscriptions/listen stream and acknowledges resourcesListChanged", async () => {
    const res = await send("subscriptions/listen", { notifications: { resourcesListChanged: true } });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let seen = "";
    while (!seen.includes("notifications/subscriptions/acknowledged")) {
      const { value, done } = await reader.read();
      if (done) break;
      seen += decoder.decode(value, { stream: true });
    }
    await reader.cancel();

    const ack = JSON.parse(seen.split("\n").find((l) => l.startsWith("data:"))!.slice(5));
    expect(ack.method).toBe("notifications/subscriptions/acknowledged");
    expect(ack.params.notifications).toEqual({ resourcesListChanged: true });
  });
});
