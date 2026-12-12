-- The shared database holds the routing catalog. The Worker can read only
-- the authenticated company's entry. Operators manage assignments separately.
CREATE TABLE public.tenants (
  org_id text PRIMARY KEY CHECK (org_id <> ''),
  tier text NOT NULL CHECK (tier IN ('shared', 'dedicated')),
  binding_name text NOT NULL,
  CHECK ((tier = 'shared' AND binding_name = 'HYPERDRIVE') OR
         (tier = 'dedicated' AND binding_name = 'HYPERDRIVE_ENTERPRISE'))
);

CREATE UNIQUE INDEX tenants_dedicated_binding
  ON public.tenants (binding_name) WHERE tier = 'dedicated';

ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_catalog_isolation ON public.tenants
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT ON public.tenants TO stockroom_app;
