-- 0014: business events, written as an outbox.
--
-- An event is written in the SAME transaction as the change that caused it
-- (the transactional outbox pattern). So a rolled-back order leaves no event,
-- and a committed order always has one. A queue message then points at the
-- row; if that message is lost, the row is still here and list_recent_events
-- reads it directly.
--
-- The unique key (org_id, event_type, dedupe_key) makes each event happen
-- once: one order.created per order, and one sales.threshold_reached per
-- company per month, however many orders cross the line.

CREATE TABLE public.outbox_events (
  org_id       text        NOT NULL CHECK (org_id <> ''),
  event_id     uuid        NOT NULL DEFAULT gen_random_uuid(),
  event_type   text        NOT NULL CHECK (event_type IN ('order.created', 'sales.threshold_reached')),
  dedupe_key   text        NOT NULL CHECK (dedupe_key <> ''),  -- the order id, or the month (YYYY-MM)
  payload      jsonb       NOT NULL,                           -- small and actionable: IDs and totals, no full records
  created_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,                                    -- set when the queue consumer has handled the event
  PRIMARY KEY (org_id, event_id),
  UNIQUE (org_id, event_type, dedupe_key)
);

CREATE INDEX outbox_events_recent ON public.outbox_events (org_id, event_type, created_at DESC);

ALTER TABLE public.outbox_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outbox_events FORCE ROW LEVEL SECURITY;
CREATE POLICY outbox_events_isolation ON public.outbox_events
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

-- The Worker records and reads events and marks them published. It never deletes one.
GRANT SELECT, INSERT, UPDATE ON public.outbox_events TO stockroom_app;
