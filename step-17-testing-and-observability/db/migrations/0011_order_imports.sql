-- 0011: bulk order imports, tracked per company.
--
-- An import is one CSV upload. The tool records it here, then the queue
-- consumer writes its rows in batches. Each row is recorded once, keyed by
-- (org_id, import_id, row_no), so a retried batch finds the row already
-- done and changes nothing. That key is what makes the consumer idempotent.
--
-- Both tables carry org_id and row-level security, like every business table.

CREATE TABLE imports (
  org_id         text        NOT NULL,
  import_id      bigint      GENERATED ALWAYS AS IDENTITY,
  started_by     text        NOT NULL,  -- the user who uploaded the CSV
  total_rows     int         NOT NULL CHECK (total_rows > 0),
  refused_reason text,                  -- set when the import must stop, for example a removed member
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, import_id)
);

CREATE TABLE import_rows (
  org_id     text   NOT NULL,
  import_id  bigint NOT NULL,
  row_no     int    NOT NULL CHECK (row_no > 0),
  status     text   NOT NULL CHECK (status IN ('done', 'failed')),
  reason     text,                      -- why the row failed, in words the user can act on
  order_id   bigint,                    -- the order written for a done row
  PRIMARY KEY (org_id, import_id, row_no),
  FOREIGN KEY (org_id, import_id) REFERENCES imports (org_id, import_id) ON DELETE CASCADE
);

ALTER TABLE imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE imports FORCE ROW LEVEL SECURITY;
ALTER TABLE import_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_rows FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON imports FOR ALL TO PUBLIC
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
CREATE POLICY tenant_isolation ON import_rows FOR ALL TO PUBLIC
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

-- The Worker's role may start imports, record rows and stop an import. It may not delete them.
GRANT SELECT, INSERT, UPDATE ON imports, import_rows TO stockroom_app;
DO $$
BEGIN
  EXECUTE format('GRANT USAGE ON SEQUENCE %s TO stockroom_app', pg_get_serial_sequence('public.imports', 'import_id'));
END
$$;
