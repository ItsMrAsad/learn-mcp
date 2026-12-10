import { env } from "cloudflare:workers";
import type { ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { forTenant } from "./db";
import { getTenant, tenantKey, tenantLogContext } from "./tenant";

export const CompanySettings = z.strictObject({
  currency: z.string().regex(/^[A-Z]{3}$/).describe("Three uppercase currency letters, such as USD or PKR"),
  fiscal_year_start: z.number().int().min(1).max(12).describe("The first fiscal month, from 1 for January to 12 for December"),
  sales_threshold: z.number().min(0).max(1_000_000_000).multipleOf(0.01).describe("Sales threshold in company currency"),
});

type Settings = z.infer<typeof CompanySettings>;
const defaults: Settings = { currency: "PKR", fiscal_year_start: 1, sales_threshold: 0 };

export async function getCompanySettings(ctx: ServerContext): Promise<Settings> {
  const tenant = getTenant(ctx);
  const key = tenantKey(tenant, "settings");
  const cached = await env.SETTINGS_CACHE.get(key, "json").catch(() => null);
  const decoded = CompanySettings.safeParse(cached);
  if (decoded.success) return decoded.data;

  const settings = await forTenant(ctx, async (db) => {
    const { rows: [row] } = await db.query(
      `SELECT currency, fiscal_year_start, sales_threshold::double precision AS sales_threshold
       FROM public.company_settings WHERE org_id = $1`, [tenant.orgId],
    );
    return row ? CompanySettings.parse(row) : defaults;
  });
  await env.SETTINGS_CACHE.put(key, JSON.stringify(settings), { expirationTtl: 60 }).catch(() => {});
  return settings;
}

export async function updateCompanySettings(ctx: ServerContext, settings: Settings): Promise<Settings> {
  const tenant = getTenant(ctx);
  await forTenant(ctx, (db) => db.query(
    `INSERT INTO public.company_settings (org_id, currency, fiscal_year_start, sales_threshold)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (org_id) DO UPDATE SET currency = EXCLUDED.currency,
       fiscal_year_start = EXCLUDED.fiscal_year_start, sales_threshold = EXCLUDED.sales_threshold`,
    [tenant.orgId, settings.currency, settings.fiscal_year_start, settings.sales_threshold],
  ));
  // The database commit is authoritative. A cache failure cannot undo it.
  await env.SETTINGS_CACHE.delete(tenantKey(tenant, "settings")).catch(() => {
    console.warn("Company settings cache invalidation failed", tenantLogContext(tenant));
  });
  return settings;
}
