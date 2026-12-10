ALTER TABLE commands DROP COLUMN runner_id;
-- Fails if two runners hold the same path: roll back on a scratch database only.
ALTER TABLE projects DROP CONSTRAINT projects_runner_id_path_key, ADD UNIQUE (path);
ALTER TABLE projects DROP COLUMN runner_id;
DROP FUNCTION default_runner_id();
DROP TABLE runners;
