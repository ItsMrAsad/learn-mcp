import { confirmGate } from "./confirm";
import { env } from "cloudflare:workers";
import type { McpServer } from "@modelcontextprotocol/server";
import { getOrgAdapter } from "better-auth/plugins/organization";
import { z } from "zod";
import { getAuth } from "./auth";
import { CompanySettings, getCompanySettings, updateCompanySettings } from "./company-settings";
import { getTenant, readMembershipRole, tenantLogContext, type Tenant } from "./tenant";

function ok<T extends Record<string, unknown>>(message: string, data: T) {
  return { content: [{ type: "text" as const, text: message }], structuredContent: data };
}

function fail(message: string) {
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

class CompanyError extends Error {}

async function runCompanyTool<T>(tenant: Tenant, work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof CompanyError) return fail(error.message);
    console.error("Company tool failed", tenantLogContext(tenant));
    return fail("Stockroom could not complete this company request. Try again shortly.");
  }
}

async function requireAdmin(userId: string, orgId: string): Promise<void> {
  if (await readMembershipRole(userId, orgId) !== "admin") {
    throw new CompanyError("Forbidden (403): only a current company admin can do this.");
  }
}

const NoArguments = z.strictObject({});
const Email = z.string().trim().toLowerCase().max(254).pipe(z.email());
const ReadOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const Write = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

function organizationAdapter(auth: Awaited<ReturnType<typeof getAuth>["$context"]>) {
  // Better Auth's helper expects a broad AuthContext while $context carries
  // the concrete adapter options. Both use the same organization schema.
  return getOrgAdapter(auth as unknown as Parameters<typeof getOrgAdapter>[0]);
}

export function registerCompanyTools(server: McpServer): void {
  server.registerTool("list_my_companies", {
    title: "List my companies",
    description: "List the companies you currently belong to and show which one this connection uses.",
    inputSchema: NoArguments,
    outputSchema: z.object({ companies: z.array(z.object({ name: z.string(), current: z.boolean() })), reconnect: z.string() }),
    annotations: ReadOnly,
  }, async (_args, ctx) => {
    const tenant = getTenant(ctx);
    return runCompanyTool(tenant, async () => {
      const rows = await env.DB.prepare(
        `SELECT o.name, o.id = ? AS current FROM organization o
         JOIN member m ON m.organizationId = o.id WHERE m.userId = ?
         ORDER BY current DESC, o.name, o.id LIMIT 100`,
      ).bind(tenant.orgId, tenant.userId).all<{ name: string; current: number }>();
      const companies = rows.results.map((r) => ({ name: r.name, current: r.current === 1 }));
      const reconnect = "To work in a different company, reconnect Stockroom and choose that company during sign-in.";
      const names = companies.map(({ name, current }) => `${name}${current ? " (current)" : ""}`).join(", ");
      return ok(`${names || "No current company memberships"}. ${reconnect}`, { companies, reconnect });
    });
  });

  server.registerTool("get_company_settings", {
    title: "Get company settings",
    description: "Show this company's currency, first fiscal month and sales threshold.",
    inputSchema: NoArguments,
    outputSchema: CompanySettings,
    annotations: ReadOnly,
  }, async (_args, ctx) => runCompanyTool(getTenant(ctx), async () => {
    const settings = await getCompanySettings(ctx);
    return ok(`${settings.currency}, fiscal month ${settings.fiscal_year_start}, sales threshold ${settings.sales_threshold}.`, settings);
  }));

  server.registerTool("update_company_settings", {
    title: "Update company settings",
    description: "Replace this company's currency, first fiscal month and sales threshold. Only company admins can update settings.",
    inputSchema: CompanySettings,
    outputSchema: CompanySettings,
    annotations: Write,
  }, async (settings, ctx) => {
    const tenant = getTenant(ctx);
    const gate = await confirmGate(ctx, { tool: "update_company_settings", args: settings, message: "Replace this company's currency, first fiscal month and sales threshold?", typeToConfirm: "SAVE" });
    if (!gate.ok) return gate.result;
    return runCompanyTool(tenant, async () => {
      await requireAdmin(tenant.userId, tenant.orgId);
      return ok("Company settings updated.", await updateCompanySettings(ctx, settings));
    });
  });

  server.registerTool("invite_member", {
    title: "Invite a company member",
    description: "Create a member invitation for this company. An admin shares the returned link privately with the invitee. Stockroom sends no email.",
    inputSchema: z.strictObject({ email: Email.describe("Email address of the person you want to invite") }),
    outputSchema: z.object({ invitation_url: z.url(), expires_at: z.iso.datetime() }),
    annotations: { ...Write, destructiveHint: false, idempotentHint: false },
  }, async ({ email }, ctx) => {
    const tenant = getTenant(ctx);
    return runCompanyTool(tenant, async () => {
      const auth = await getAuth().$context;
      const adapter = organizationAdapter(auth);
      const inviter = await auth.internalAdapter.findUserById(tenant.userId);
      await requireAdmin(tenant.userId, tenant.orgId);
      if (!inviter) throw new CompanyError("Forbidden (403): reconnect with a company admin account.");
      if (await adapter.findMemberByEmail({ email, organizationId: tenant.orgId })) {
        throw new CompanyError("That email is already a member of this company.");
      }
      const [existing] = await adapter.findPendingInvitation({ email, organizationId: tenant.orgId });
      const invitation = existing ?? await adapter.createInvitation({
        invitation: { email, organizationId: tenant.orgId, role: "member", teamIds: [] }, user: inviter,
      });
      const url = new URL("/accept-invitation", env.BETTER_AUTH_URL);
      url.hash = new URLSearchParams({ invitation: invitation.id }).toString();
      return ok(`Share this invitation privately with the invitee: ${url.href}`, {
        invitation_url: url.href, expires_at: new Date(invitation.expiresAt).toISOString(),
      });
    });
  });

  server.registerTool("remove_member", {
    title: "Remove a company member",
    description: "Remove an ordinary member from this company by email. This revokes access on their next call. Company admins manage other admins through the browser.",
    inputSchema: z.strictObject({
      email: Email.describe("Email address of the company member to remove"),
    }),
    outputSchema: z.object({ removed: z.literal(true) }),
    annotations: Write,
  }, async ({ email }, ctx) => {
    const tenant = getTenant(ctx);
    const gate = await confirmGate(ctx, { tool: "remove_member", args: { email }, message: "Remove " + email + " from this company? They lose access on their next call.", typeToConfirm: email });
    if (!gate.ok) return gate.result;
    return runCompanyTool(tenant, async () => {
      const auth = await getAuth().$context;
      const adapter = organizationAdapter(auth);
      await requireAdmin(tenant.userId, tenant.orgId);
      const member = await adapter.findMemberByEmail({ email, organizationId: tenant.orgId });
      if (!member) throw new CompanyError("No matching member in this company.");
      if (member.role !== "member") throw new CompanyError("Only ordinary members can be removed with this tool.");
      await requireAdmin(tenant.userId, tenant.orgId);
      // Match the role in the delete itself, so a concurrent promotion protects the target.
      const removed = await auth.adapter.deleteMany({ model: "member", where: [
        { field: "id", value: member.id }, { field: "organizationId", value: tenant.orgId },
        { field: "role", value: "member" },
      ] });
      if (removed !== 1) throw new CompanyError("That membership changed. Check the company member list and try again.");
      return ok("Member removed. Their existing connection can no longer access this company.", { removed: true as const });
    });
  });
}
