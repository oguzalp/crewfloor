-- #111: what an unattended Claude step does with an action its permissions leave to a person:
-- 'deny' refuses it (the default), 'auto' lets Claude Code's auto mode classifier decide.
ALTER TABLE workflows ADD COLUMN permission_review text NOT NULL DEFAULT 'deny'
  CHECK (permission_review IN ('deny', 'auto'));
