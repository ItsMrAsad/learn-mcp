ALTER TABLE reports ADD COLUMN period_months int NOT NULL DEFAULT 12 CHECK (period_months BETWEEN 1 AND 24);
ALTER TABLE reports ADD COLUMN is_task boolean NOT NULL DEFAULT false;
ALTER TABLE reports ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE reports DROP CONSTRAINT reports_state_check;
ALTER TABLE reports ADD CONSTRAINT reports_state_check CHECK (
  state IN ('queued', 'awaiting_confirmation', 'reading_sales', 'saving_draft',
            'awaiting_approval', 'published', 'refused', 'expired', 'cancelled')
);

CREATE FUNCTION touch_report() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.state, NEW.reason) IS DISTINCT FROM (OLD.state, OLD.reason) THEN
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER report_progress_timestamp BEFORE UPDATE ON reports
  FOR EACH ROW EXECUTE FUNCTION touch_report();
