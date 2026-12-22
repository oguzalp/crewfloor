-- #159: files an agent hands over with the platform `add_deliverable` tool, one row per version.
CREATE TABLE deliverables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- NULL for a run without a task: its files belong to the run.
  task_id uuid REFERENCES tasks(id) ON DELETE CASCADE,
  run_id uuid NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  name text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  title text,
  mime text NOT NULL,
  size integer NOT NULL CHECK (size > 0),
  sha256 text NOT NULL,
  content bytea NOT NULL,
  state text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'approved', 'changes_requested')),
  note text,
  decided_by uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX deliverables_task_version ON deliverables (task_id, name, version)
  WHERE task_id IS NOT NULL;
CREATE UNIQUE INDEX deliverables_run_version ON deliverables (run_id, name, version)
  WHERE task_id IS NULL;
CREATE INDEX deliverables_run ON deliverables (run_id);
