-- 0015: an audit log of changes (step 16, risk R5).
--
-- One row per change a person makes through a tool (write and admin tools),
-- with who, which tool, the outcome and the request ID, so an incident can be
-- traced. It never stores the arguments, the text typed, or any secret: a row
-- says WHAT happened, not the data itself.
--
-- Append only: the Worker can insert and read, and never update or delete, so
-- a bug or a steered model cannot rewrite the history it left behind.

CREATE TABLE public.audit_log (
  org_id     text        NOT NULL CHECK (org_id <> ''),
  audit_id   bigint      GENERATED ALWAYS AS IDENTITY,
  user_id    text        NOT NULL CHECK (user_id <> ''),
  tool       text        NOT NULL CHECK (tool <> ''),
  outcome    text        NOT NULL CHECK (outcome IN ('ok', 'error', 'refused')),
  request_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, audit_id)
);

CREATE INDEX audit_log_recent ON public.audit_log (org_id, created_at DESC);

ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_log_isolation ON public.audit_log
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

-- Insert and read only. No UPDATE and no DELETE, for the connector role.
GRANT SELECT, INSERT ON public.audit_log TO stockroom_app;
