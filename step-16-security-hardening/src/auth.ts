import { env } from "cloudflare:workers";
import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { mcp } from "@better-auth/mcp";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "./cimd-fetch";
import { ALL_SCOPES } from "./scopes";

// The public address of this Worker, e.g. https://learn-mcp-step-16.<you>.workers.dev
// (http://localhost:8787 in .dev.vars for local development).
const baseURL = env.BETTER_AUTH_URL;

// The MCP endpoint is the "protected resource". Every token is issued for it
// and only for it, so a token for another server is refused here.
export const MCP_RESOURCE = `${baseURL}/mcp`;

// How many companies a user belongs to, and the first one they joined.
async function memberships(userId: string): Promise<string[]> {
  const rows = await env.DB.prepare(
    `SELECT organizationId FROM member WHERE userId = ? ORDER BY createdAt ASC`,
  )
    .bind(userId)
    .all<{ organizationId: string }>();
  return rows.results.map((r) => r.organizationId);
}

// Built on first use, inside a request: Better Auth does some setup that
// Cloudflare doesn't allow while the Worker is starting up.
function createAuth() {
  return betterAuth({
  baseURL,
  secret: env.BETTER_AUTH_SECRET,
  // D1 holds ONLY auth data: users, sessions, companies, members, OAuth
  // clients and tokens. Business data never goes here.
  database: env.DB,

  // Staff sign in with an email and password on our own sign-in page. (A
  // company's own identity provider can be added later with the SSO plugin.)
  emailAndPassword: { enabled: true, minPasswordLength: 10 },

  plugins: [
    // Companies (tenants) and roles. Whoever creates a company is its admin.
    organization({ creatorRole: "admin", requireEmailVerificationOnInvitation: true }),

    // Signs access tokens as JWTs and publishes the public keys (JWKS), so the
    // /mcp endpoint can verify a token's signature, issuer, audience and expiry.
    jwt(),

    // Turns this Worker into the OAuth 2.1 authorization server for the MCP
    // endpoint and serves the discovery metadata clients look for.
    mcp({
      resource: MCP_RESOURCE,
      // Step 16, R3: the permissions a connection can ask for. Clients list
      // them as scopes, and the consent page shows them to the person.
      scopes: [...ALL_SCOPES],
      loginPage: "/sign-in",
      consentPage: "/consent",
      // Dynamic Client Registration stays off by default; clients identify
      // themselves with a Client ID Metadata Document (below). We allow DCR
      // only as the fallback the spec still permits for older clients.
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,

      // After sign-in, ask which company to connect if the user has more than
      // one. The chosen company becomes the consent's referenceId...
      postLogin: {
        page: "/select-company",
        consentReferenceId: ({ session }) =>
          (session as { activeOrganizationId?: string | null }).activeOrganizationId ?? undefined,
        shouldRedirect: async ({ user, session, isContinuation }) => {
          const active = (session as { activeOrganizationId?: string | null }).activeOrganizationId;
          const orgs = await memberships(user.id);
          // Coming back from the picker: continue only if the chosen company
          // really is one of this user's companies.
          if (isContinuation) return !active || !orgs.includes(active);
          return orgs.length > 1 || !active;
        },
      },

      // ...and goes into the access token as org_id. The token says which
      // company; the role is NOT put in the token: /mcp looks it up in the
      // member table on every request, so a removal or demotion takes effect
      // on the very next call.
      customAccessTokenClaims: ({ referenceId }) => (referenceId ? { org_id: referenceId } : {}),
    }),

    // Client ID Metadata Documents: a client's id is the URL of a JSON file
    // describing it (ChatGPT uses https://chatgpt.com/oauth/client.json).
    cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" }),
  ],

  databaseHooks: {
    user: {
      create: {
        // Every new user gets a personal company, with themselves as admin.
        after: async (user) => {
          await getAuth().api.createOrganization({
            body: {
              name: `${user.name || user.email}'s company`,
              slug: `personal-${user.id.toLowerCase()}`,
              userId: user.id,
            },
          });
        },
      },
    },
    session: {
      create: {
        // Start every session in the user's first company, so a user with
        // only their personal company never has to pick one.
        before: async (session) => {
          const [first] = await memberships(session.userId);
          return { data: { ...session, activeOrganizationId: first ?? null } };
        },
      },
    },
  },
});
}

let instance: ReturnType<typeof createAuth> | undefined;

/** The Better Auth instance, created once per Worker copy on the first request. */
export function getAuth() {
  instance ??= createAuth();
  return instance;
}
