-- 0005: production data access. A least-privilege role for the Worker, and
-- row-level security (RLS) so the database itself keeps companies apart.
--
-- Two roles:
--   - the OWNER (the role in your Neon connection string) runs migrations and
--     the seed script;
--   - stockroom_app is what the Worker connects as, through Hyperdrive. It can
--     read the business tables and add orders, and nothing else: no schema
--     changes, no TRUNCATE, no BYPASSRLS.
--
-- The role is made HERE, in SQL, on purpose: a role made in the Neon console
-- joins neon_superuser and gets BYPASSRLS, which skips every policy.
-- It starts as NOLOGIN; scripts/app-role.ts gives it a password and LOGIN, so
-- no password is ever committed.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stockroom_app') THEN
    CREATE ROLE stockroom_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;
-- Not ALTER ROLE ... NOSUPERUSER: on Neon the owner is not a superuser, and
-- Postgres refuses to touch the SUPERUSER flag at all for a non-superuser.
-- Instead, check the flags and stop if the role could skip the policies.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stockroom_app'
             AND (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole)) THEN
    RAISE EXCEPTION 'stockroom_app has SUPERUSER, BYPASSRLS, CREATEDB or CREATEROLE; drop it and run the migration again';
  END IF;
END
$$;

-- Row-level security on every table that holds a company's rows.
-- ENABLE turns it on; FORCE applies it to the table's owner too, so no role we
-- connect as skips it by accident. One policy for ALL roles:
--   USING      = which rows a query may see, update or delete;
--   WITH CHECK = which rows it may write.
-- current_setting('app.tenant_id', true) is NULL when no company is set, and
-- org_id = NULL is never true, so a query with no company sees nothing
-- (it fails closed). The company is set per transaction by forTenant() in
-- src/db.ts, with set_config('app.tenant_id', $1, true).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['public.categories', 'public.customers', 'public.products',
                           'public.orders', 'public.order_items', 'staging.flat_sales']
  LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %s FOR ALL TO PUBLIC
         USING (org_id = current_setting(''app.tenant_id'', true))
         WITH CHECK (org_id = current_setting(''app.tenant_id'', true))', t);
  END LOOP;
END
$$;

-- The 1NF and 2NF views read staging.flat_sales. A normal view runs as its
-- OWNER, which would let the app role read through it past RLS. security_invoker
-- makes a view run as the caller, so the caller's policies apply.
ALTER VIEW staging.sales_1nf       SET (security_invoker = true);
ALTER VIEW staging.orders_2nf      SET (security_invoker = true);
ALTER VIEW staging.order_lines_2nf SET (security_invoker = true);
ALTER VIEW staging.products_2nf    SET (security_invoker = true);

-- What the app role may do: read everything the tools read, and add orders.
GRANT USAGE ON SCHEMA public, staging TO stockroom_app;
GRANT SELECT ON public.categories, public.customers, public.products, public.orders, public.order_items TO stockroom_app;
GRANT SELECT ON staging.flat_sales, staging.sales_1nf, staging.orders_2nf, staging.order_lines_2nf, staging.products_2nf TO stockroom_app;
GRANT INSERT ON public.orders, public.order_items TO stockroom_app;
-- create_order takes the next order id from the orders table's sequence.
DO $$
BEGIN
  EXECUTE format('GRANT USAGE ON SEQUENCE %s TO stockroom_app', pg_get_serial_sequence('public.orders', 'order_id'));
END
$$;

-- Functions can be called by everyone (PUBLIC) by default. The staging
-- functions are for the owner's seed script only.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA staging FROM PUBLIC;

-- RLS does not apply to TRUNCATE, so no role may TRUNCATE a business table.
-- The app role was never given it; the owner gives it up here.
REVOKE TRUNCATE ON public.categories, public.customers, public.products, public.orders, public.order_items,
                   staging.flat_sales FROM CURRENT_USER;

-- The seed function now sets the company itself, because FORCE applies the
-- policies to the owner too. It reads the demo company's rows as org_demo,
-- then writes the copy as the new company.
CREATE OR REPLACE FUNCTION staging.seed_company(p_org text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_org IS NULL OR p_org = '' OR p_org = 'org_demo' THEN
    RAISE EXCEPTION 'seed_company needs a real company id';
  END IF;

  PERFORM set_config('app.tenant_id', p_org, true);
  IF EXISTS (SELECT 1 FROM orders WHERE org_id = p_org) THEN
    RETURN;
  END IF;

  PERFORM set_config('app.tenant_id', 'org_demo', true);
  CREATE TEMP TABLE demo_rows AS
    SELECT row_id, order_ref, order_date, customer_name, customer_email, customer_city,
           product_names, categories, unit_prices, quantities
      FROM staging.flat_sales WHERE org_id = 'org_demo';

  PERFORM set_config('app.tenant_id', p_org, true);
  INSERT INTO staging.flat_sales
    (org_id, order_ref, order_date, customer_name, customer_email, customer_city, product_names, categories, unit_prices, quantities)
  SELECT p_org, order_ref, order_date, customer_name, customer_email, customer_city, product_names, categories, unit_prices, quantities
    FROM demo_rows ORDER BY row_id;
  DROP TABLE demo_rows;

  PERFORM staging.load_company(p_org);
END;
$$;
REVOKE EXECUTE ON FUNCTION staging.seed_company(text) FROM PUBLIC;
