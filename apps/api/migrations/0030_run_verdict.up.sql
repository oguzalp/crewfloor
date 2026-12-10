-- #59: the verdict advance() used for a step run, kept for agent quality metrics. NULL = no verdict
-- (not a verdict step, or a run older than this migration); never backfilled from events.
ALTER TABLE runs ADD COLUMN verdict text CHECK (verdict IN ('pass', 'fail'));
