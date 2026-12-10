-- #67 (67a): several runners per workspace, each with its own revocable credential.
CREATE TABLE runners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  -- NULL = authenticates with RUNNER_TOKEN from the control plane's .env.
  token_hash text UNIQUE,
  prefix text,
  is_default boolean NOT NULL DEFAULT false,
  last_seen_at timestamptz,
  -- The redacted body of its last heartbeat.
  health jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  UNIQUE (workspace_id, name)
);
CREATE UNIQUE INDEX runners_one_default ON runners ((true)) WHERE is_default;
CREATE UNIQUE INDEX runners_one_env ON runners ((true)) WHERE token_hash IS NULL;
-- 0044 always inserts the one workspace, so a fresh install gets its env runner here too.
INSERT INTO runners (workspace_id, name, is_default)
  SELECT id, 'This machine', true FROM workspaces ORDER BY created_at LIMIT 1;
-- A column default cannot hold a subquery; a new project without a runner goes to the default.
CREATE FUNCTION default_runner_id() RETURNS uuid LANGUAGE sql STABLE
  AS $$ SELECT id FROM runners WHERE is_default $$;
ALTER TABLE projects ADD COLUMN runner_id uuid REFERENCES runners(id);
UPDATE projects SET runner_id = default_runner_id();
ALTER TABLE projects ALTER COLUMN runner_id SET DEFAULT default_runner_id(),
  ALTER COLUMN runner_id SET NOT NULL;
-- 0001 declared path UNIQUE inline, so Postgres named it projects_path_key.
ALTER TABLE projects DROP CONSTRAINT projects_path_key, ADD UNIQUE (runner_id, path);
-- Set only for a project-bound command without a run (observe); others route by run or default.
ALTER TABLE commands ADD COLUMN runner_id uuid REFERENCES runners(id);
