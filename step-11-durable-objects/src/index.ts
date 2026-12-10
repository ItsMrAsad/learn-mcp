import { requireMcpAuth } from "@better-auth/mcp";
import { MCP_RESOURCE, getAuth } from "./auth";
import { acceptInvitationPage, consentPage, selectCompanyPage, signInPage } from "./pages";
import { mcpHandler } from "./server";
import { TenantError, resolveTenant, toAuthInfo } from "./tenant";

// The Durable Object class must be exported from the Worker's main module.
export { UserState } from "./user-state";

// /mcp requires a valid access token: right signature (our JWKS), issuer,
// audience (this /mcp URL only) and expiry. Without one, it answers 401 with a
// WWW-Authenticate header pointing to our discovery metadata, which is how
// Claude and ChatGPT know to start the sign-in.
const buildProtectedMcp = () => requireMcpAuth(
  getAuth(),
  async (request, claims) => {
    try {
      const tenant = await resolveTenant(claims);
      const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
      return await mcpHandler.fetch(request, { authInfo: toAuthInfo(token, claims, tenant) });
    } catch (error) {
      if (error instanceof TenantError) {
        return Response.json(
          { jsonrpc: "2.0", id: null, error: { code: -32001, message: error.message } },
          { status: error.status },
        );
      }
      return Response.json(
        { jsonrpc: "2.0", id: null, error: { code: -32002, message: "The company's data service is unavailable. Try again shortly." } },
        { status: 503 },
      );
    }
  },
  { resource: MCP_RESOURCE },
);

let protectedMcp: ReturnType<typeof buildProtectedMcp> | undefined;

export default {
  async fetch(request, _env, _ctx): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/mcp") {
      protectedMcp ??= buildProtectedMcp();
      return protectedMcp(request);
    }

    // Better Auth: sign-in, OAuth endpoints, JWKS, and the discovery documents
    // (/.well-known/oauth-protected-resource and oauth-authorization-server).
    if (path.startsWith("/api/auth/") || path.startsWith("/.well-known/")) {
      return getAuth().handler(request);
    }

    if (request.method === "GET") {
      if (path === "/sign-in") return signInPage();
      if (path === "/consent") return consentPage();
      if (path === "/select-company") return selectCompanyPage();
      if (path === "/accept-invitation") return acceptInvitationPage();
    }

    return new Response("learn-mcp-step-11: the MCP endpoint is /mcp", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
