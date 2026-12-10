-- #238: the transcript tail and hooks report the same items under a stable `data.key`; the API
-- looks keys up per session before inserting, so a repeat is stored once.
CREATE INDEX IF NOT EXISTS external_session_events_key
  ON external_session_events (session_id, (data->>'key'));
