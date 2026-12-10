CREATE EXTENSION IF NOT EXISTS vector;

-- A branch inherits the previous dedicated route. Keep that record and give
-- Step 08's fresh auth database its own enterprise slot on this branch.
ALTER TABLE tenants DROP CONSTRAINT tenants_check;
ALTER TABLE tenants ADD CONSTRAINT tenants_binding_check
  CHECK ((tier = 'shared' AND binding_name = 'HYPERDRIVE') OR
         (tier = 'dedicated' AND binding_name IN ('HYPERDRIVE_ENTERPRISE', 'HYPERDRIVE_ENTERPRISE_STEP_08')));

CREATE TABLE policy_documents (
  org_id text NOT NULL,
  document text NOT NULL,
  revision bigint NOT NULL DEFAULT 1,
  PRIMARY KEY (org_id, document)
);

CREATE TABLE policy_passages (
  org_id text NOT NULL,
  document text NOT NULL,
  line integer NOT NULL CHECK (line > 0),
  content text NOT NULL,
  embedding vector(1024) NOT NULL,
  PRIMARY KEY (org_id, document, line),
  FOREIGN KEY (org_id, document) REFERENCES policy_documents (org_id, document) ON DELETE CASCADE
);

DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['policy_documents', 'policy_passages']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', relation);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (org_id = current_setting(''app.tenant_id'', true))
         WITH CHECK (org_id = current_setting(''app.tenant_id'', true))', relation);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON policy_documents TO stockroom_app;
GRANT SELECT, INSERT, DELETE ON policy_passages TO stockroom_app;

ALTER TABLE products ADD COLUMN description text;
ALTER TABLE products ADD COLUMN description_embedding vector(1024);

CREATE FUNCTION stockroom_product_description(product_name text, company_id text, product_category_id bigint)
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER AS $$
SELECT CASE product_name
  WHEN 'Vaccine Cooler 25L' THEN 'Insulated medical cooler for transporting temperature-sensitive vaccines.'
  WHEN 'Insulated Box 40L' THEN 'Large insulated box for carrying chilled food and other perishables.'
  WHEN 'Temperature Logger' THEN 'Electronic temperature recorder for monitoring conditions during cold-chain shipments.'
  WHEN 'Ice Pack 1kg' THEN 'Reusable frozen pack for keeping insulated shipping boxes cold.'
  ELSE product_name || ' is a catalog item in the ' || (
    SELECT categories.name FROM categories
    WHERE categories.org_id = company_id AND categories.category_id = product_category_id
  ) || ' category.'
END;
$$;

-- This owner-only backfill and the two ALTERs run in the same migration transaction.
ALTER TABLE categories NO FORCE ROW LEVEL SECURITY;
ALTER TABLE products NO FORCE ROW LEVEL SECURITY;
UPDATE products SET description = stockroom_product_description(name, org_id, category_id);
ALTER TABLE products FORCE ROW LEVEL SECURITY;
ALTER TABLE categories FORCE ROW LEVEL SECURITY;

CREATE INDEX policy_passages_embedding_hnsw
  ON policy_passages USING hnsw (embedding vector_cosine_ops);
CREATE INDEX products_description_embedding_hnsw
  ON products USING hnsw (description_embedding vector_cosine_ops)
  WHERE description_embedding IS NOT NULL;
