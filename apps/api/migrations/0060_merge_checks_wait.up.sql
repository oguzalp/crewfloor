-- #66: how long a merge gate waits for running checks (0 = refuse at once, as before), and, on a
-- workflow instance waiting for checks, when its merge is tried again and when waiting stops.
ALTER TABLE projects ADD COLUMN checks_timeout_minutes integer NOT NULL DEFAULT 60;
ALTER TABLE workflow_instances ADD COLUMN retry_at timestamptz, ADD COLUMN checks_deadline timestamptz;
