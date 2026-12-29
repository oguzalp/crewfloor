-- #242: a transcript can be loaded long after it was written, so retention counts from the time an
-- item was stored, not from the time the provider wrote it.
ALTER TABLE external_session_events ADD COLUMN stored_at timestamptz;
UPDATE external_session_events SET stored_at = at;
ALTER TABLE external_session_events
  ALTER COLUMN stored_at SET DEFAULT now(),
  ALTER COLUMN stored_at SET NOT NULL;
CREATE INDEX external_session_events_stored_at ON external_session_events(stored_at);
