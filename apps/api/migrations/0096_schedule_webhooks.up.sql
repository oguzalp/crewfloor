-- #192: a schedule can have a webhook address that starts it, with or without a time pattern.
ALTER TABLE schedules
  ALTER COLUMN next_at DROP NOT NULL,
  ADD COLUMN webhook jsonb,
  ADD COLUMN webhook_secret bytea,
  ADD COLUMN webhook_refused text,
  ADD COLUMN webhook_refused_at timestamptz;
CREATE TABLE schedule_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id uuid NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  -- The message's own id, or the hash of its body.
  dedup_key text NOT NULL,
  state text NOT NULL CHECK (state IN
    ('waiting', 'started', 'not_matched', 'over_limit', 'line_full', 'paused', 'expired')),
  -- The chosen fields, only while the message waits; the run holds them afterwards.
  field_values jsonb,
  repeats integer NOT NULL DEFAULT 0,
  run_id uuid REFERENCES runs(id) ON DELETE SET NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX schedule_deliveries_schedule ON schedule_deliveries (schedule_id, received_at DESC);
CREATE INDEX schedule_deliveries_run ON schedule_deliveries (run_id) WHERE run_id IS NOT NULL;
