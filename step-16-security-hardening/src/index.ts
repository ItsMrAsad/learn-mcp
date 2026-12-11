import { requireMcpAuth } from "@better-auth/mcp";
import { MCP_RESOURCE, getAuth } from "./auth";
import { acceptInvitationPage, consentPage, selectCompanyPage, signInPage } from "./pages";
import { IMPORT_DLQ, ImportBatch, importBatch, setAsideBatch } from "./imports";
import { mcpHandler } from "./server";
import { TenantError, resolveTenant, toAuthInfo } from "./tenant";
import { userState } from "./draft-tools";
import { EVENTS_DLQ, EVENTS_QUEUE, handleEventBatch } from "./events";

// The Durable Object class must be exported from the Worker's main module.
export { UserState } from "./user-state";
export { GenerateSalesReport } from "./report-workflow";

// The queue consumer. One handler serves both queues: the order-import queue
// writes batches, and its dead-letter queue sets aside batches that failed
// too many times. Each message is acknowledged once its work is done, or
// retried when the failure may pass (a database error).
async function consume(batch: MessageBatch<unknown>): Promise<void> {
  for (const message of batch.messages) {
    // A malformed message can never succeed, so it is dropped rather than retried.
    const parsed = ImportBatch.safeParse(message.body);
    if (!parsed.success) {
      console.error("Dropped a malformed import message", { queue: batch.queue });
      message.ack();
      continue;
    }
    try {
      if (batch.queue === IMPORT_DLQ) await setAsideBatch(parsed.data);
      else await importBatch(parsed.data);
      message.ack();
    } catch {
      // Log the company and import, never the row values or the database message.
      console.error("Import batch failed, will retry", { company: parsed.data.tenant.orgId, importId: parsed.data.importId });
      message.retry();
    }
  }
}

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
      // Per-person limit on every call, reads included (step 16, R6). Refused before the MCP server runs.
      const slot = await userState(tenant).takeCallSlot();
      if (!slot.ok) {
        return Response.json(
          { jsonrpc: "2.0", id: null, error: { code: -32029, message: `Too many requests. Wait ${slot.retry_after_seconds} seconds, then try again.` } },
          { status: 429, headers: { "retry-after": String(slot.retry_after_seconds) } },
        );
      }
      return await mcpHandler.fetch(request, { authInfo: toAuthInfo(token, claims, tenant) });
    } catch (error) {
      if (error instanceof TenantError) {
        if (error.status === 403 && request.method === "POST" && request.headers.get("mcp-method") === "tasks/update"
          && typeof claims.sub === "string" && typeof claims.org_id === "string") {
          // A verified former member may only close their own waiting task.
          // Full tenant authority is never granted on this path.
          return mcpHandler.fetch(request, { authInfo: {
            token: "",
            clientId: "removed-task-starter",
            scopes: [],
            extra: { removedTaskStarter: { orgId: claims.org_id, userId: claims.sub } },
          } });
        }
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
  async queue(batch, _env, _ctx): Promise<void> {
    // The events queue and its dead-letter queue have their own handler.
    if (batch.queue === EVENTS_QUEUE || batch.queue === EVENTS_DLQ) {
      await handleEventBatch(batch);
      return;
    }
    await consume(batch);
  },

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

    return new Response("learn-mcp-step-16: the MCP endpoint is /mcp", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
