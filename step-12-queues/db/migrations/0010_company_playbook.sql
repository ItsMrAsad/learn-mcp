-- One playbook per company: the settings the company-playbook skill is built from.
-- Plain text, short limits. The server stores it as data and never runs it.
CREATE TABLE public.company_playbook (
  org_id text PRIMARY KEY CHECK (org_id <> ''),
  targets text NOT NULL DEFAULT '' CHECK (char_length(targets) <= 600),
  terms text NOT NULL DEFAULT '' CHECK (char_length(terms) <= 600),
  sign_off text NOT NULL DEFAULT '' CHECK (char_length(sign_off) <= 300),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Same row-level security as every business table: a company sees only its own row.
ALTER TABLE public.company_playbook ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_playbook FORCE ROW LEVEL SECURITY;
CREATE POLICY company_playbook_isolation ON public.company_playbook
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE ON public.company_playbook TO stockroom_app;
