ALTER TABLE workflow_instances DROP COLUMN retry_at, DROP COLUMN checks_deadline;
ALTER TABLE projects DROP COLUMN checks_timeout_minutes;
