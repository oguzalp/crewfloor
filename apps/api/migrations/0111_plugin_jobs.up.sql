-- #4: plugin steps the runner does for the web app, and the newest version of each plugin.
CREATE TABLE plugin_jobs (
  id uuid PRIMARY KEY,
  job jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed')),
  result jsonb,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE host_plugins ADD COLUMN latest_version text;
