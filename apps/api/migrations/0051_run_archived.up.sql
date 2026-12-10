-- #286: a finished run the user archived: out of the lists, still counted in usage and budgets.
ALTER TABLE runs ADD COLUMN archived_at timestamptz;
CREATE INDEX runs_archived_at ON runs (archived_at) WHERE archived_at IS NOT NULL;
