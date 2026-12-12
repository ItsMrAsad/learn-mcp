CREATE TABLE reports (
  org_id       text        NOT NULL,
  run_id       uuid        NOT NULL,
  started_by   text        NOT NULL,
  sales_year   int         NOT NULL CHECK (sales_year BETWEEN 1900 AND 9998),
  state        text        NOT NULL DEFAULT 'queued'
               CHECK (state IN ('queued', 'reading_sales', 'saving_draft', 'awaiting_approval', 'published', 'refused', 'expired')),
  summary      jsonb,
  reason       text,
  approved_by  text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  PRIMARY KEY (org_id, run_id)
);

ALTER TABLE reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE reports FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON reports FOR ALL TO PUBLIC
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE ON reports TO stockroom_app;
