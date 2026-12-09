import { exports } from "cloudflare:workers";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { V, signUp } from "./helpers";

const get = (path: string) => exports.default.fetch(`http://localhost${path}`, { headers: { host: "localhost" } });

function mcpPost(headers: Record<string, string> = {}) {
  return exports.default.fetch("http://localhost/mcp", {
    method: "POST",
    headers: {
      host: "localhost",
      "mcp-method": "tools/list",
      "mcp-protocol-version": V,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: { _meta: { "io.modelcontextprotocol/protocolVersion": V, "io.modelcontextprotocol/clientCapabilities": {} } },
    }),
  });
}

describe("the /mcp endpoint is protected", () => {
  it("answers 401 with a pointer to the discovery metadata when there is no token", async () => {
    const res = await mcpPost();
    expect(res.status).toBe(401);
    const challenge = res.headers.get("www-authenticate") ?? "";
    expect(challenge).toMatch(/^Bearer /);
    expect(challenge).toContain("resource_metadata=");
    expect(challenge).toContain("/.well-known/oauth-protected-resource");
  });

  it("refuses a token that isn't one of ours", async () => {
    const fake =
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhdHRhY2tlciIsIm9yZ19pZCI6InZpY3RpbSIsImF1ZCI6Imh0dHA6Ly9sb2NhbGhvc3QvbWNwIn0.c2lnbmF0dXJl";
    const res = await mcpPost({ authorization: `Bearer ${fake}` });
    expect(res.status).toBe(401);
  });
});

describe("discovery metadata", () => {
  it("publishes protected resource metadata for /mcp", async () => {
    const res = await get("/.well-known/oauth-protected-resource/mcp");
    expect(res.status).toBe(200);
    const meta: any = await res.json();
    expect(meta.resource).toBe("http://localhost/mcp");
    expect(meta.authorization_servers.length).toBeGreaterThan(0);
  });

  it("publishes authorization server metadata with PKCE and client ID metadata documents", async () => {
    const meta: any = await (await get("/.well-known/oauth-authorization-server/api/auth")).json();
    expect(meta.authorization_endpoint).toContain("/oauth2/authorize");
    expect(meta.token_endpoint).toContain("/oauth2/token");
    expect(meta.code_challenge_methods_supported).toContain("S256");
    expect(meta.client_id_metadata_document_supported).toBe(true);
  });
});

describe("sign-up", () => {
  it("gives every new user a personal company where they are admin", async () => {
    const { userId, orgId } = await signUp("Asad");
    const row = await env.DB.prepare(`SELECT role FROM member WHERE userId = ? AND organizationId = ?`)
      .bind(userId, orgId)
      .first<{ role: string }>();
    expect(row?.role).toBe("admin");
  });
});

describe("sign-in pages", () => {
  it.each(["/sign-in", "/consent", "/select-company", "/accept-invitation"])("serves %s and can't be framed by another site", async (path) => {
    const res = await get(path);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  });
});
