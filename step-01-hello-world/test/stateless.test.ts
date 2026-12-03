import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const PROTOCOL_VERSION = "2026-07-28";

// One MCP tools/call request, shaped the 2026-07-28 way: no session and no
// handshake, so the protocol version travels with the request itself.
function callTool(id: number, name: string, args: Record<string, unknown>): Promise<Response> {
  return exports.default.fetch("http://localhost/mcp", {
    method: "POST",
    headers: {
      // The handler refuses a request without a Host it trusts (DNS-rebinding protection).
      host: "localhost",
      // 2026-07-28 repeats the method and tool name in headers, and the server
      // checks they match the body.
      "mcp-method": "tools/call",
      "mcp-name": name,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": PROTOCOL_VERSION,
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
}

// The response may be plain JSON or a one-event SSE stream; read either.
async function readResult(res: Response): Promise<any> {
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

describe("step 01 server", () => {
  it("answers 20 concurrent greet calls, each with its own name", async () => {
    const names = Array.from({ length: 20 }, (_, i) => `Person${i}`);
    const responses = await Promise.all(names.map((name, i) => callTool(i + 1, "greet", { name })));

    for (const [i, res] of responses.entries()) {
      expect(res.status).toBe(200);
      const body = await readResult(res);
      expect(body.id).toBe(i + 1);
      expect(body.result.structuredContent.greeting).toContain(names[i]);
      // No other caller's name may appear in this answer.
      for (const other of names) {
        if (other !== names[i]) expect(body.result.content[0].text).not.toContain(`${other}!`);
      }
    }
  });

  it("returns a recoverable error for an unknown timezone", async () => {
    const body = await readResult(await callTool(1, "get_time", { timezone: "Mars/Olympus" }));
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain("not a valid IANA timezone");
  });

  it("rejects an empty name", async () => {
    const body = await readResult(await callTool(1, "greet", { name: "" }));
    expect(body.result?.isError ?? Boolean(body.error)).toBe(true);
  });
});
