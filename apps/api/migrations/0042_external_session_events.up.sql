-- #236: content of external sessions at activity or full capture level, one row per item.
-- `bytes` is the stored body size, so the 20 MB per-session cap never has to re-read bodies.
-- Numbered 0042: it first shipped as a second 0041 beside 0041_pick_import (#236), so it must
-- not fail on a database that already recorded it under 0041.
CREATE TABLE IF NOT EXISTS external_session_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id text NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  seq integer NOT NULL,
  at timestamptz NOT NULL,
  kind text NOT NULL
    CHECK (kind IN ('prompt', 'assistant', 'thinking', 'tool_call', 'tool_result', 'notice')),
  tool_name text,
  tool_use_id text,
  text text CHECK (octet_length(text) <= 32768),
  data jsonb NOT NULL DEFAULT '{}',
  input_tokens bigint,
  output_tokens bigint,
  bytes integer NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS external_session_events_session_seq ON external_session_events(session_id, seq);
CREATE INDEX IF NOT EXISTS external_session_events_at ON external_session_events(at);
