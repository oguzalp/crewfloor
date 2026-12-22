-- #154: a goal belongs to one project, so its tasks run in one place. NULL = made before this and
-- not run yet; the first batch of the goal sets it.
ALTER TABLE goals ADD COLUMN project_id uuid REFERENCES projects(id) ON DELETE SET NULL;
UPDATE goals SET project_id = (SELECT id FROM projects LIMIT 1) WHERE (SELECT count(*) FROM projects) = 1;
