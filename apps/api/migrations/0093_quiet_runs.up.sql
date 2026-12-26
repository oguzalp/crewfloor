-- #189: a run that went quiet, or a queued one its offline runner keeps waiting. quiet_since is its
-- last sign of life (or when the wait began), quiet_at when the worker noticed. NULL = not quiet.
ALTER TABLE runs ADD COLUMN quiet_since timestamptz, ADD COLUMN quiet_at timestamptz;
