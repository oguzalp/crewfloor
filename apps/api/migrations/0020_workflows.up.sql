-- #46: workflows are data; the worker's workflowTick() starts and advances their instances.
CREATE TABLE workflows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  project_id uuid NOT NULL REFERENCES projects(id),
  trigger jsonb,
  enabled boolean NOT NULL DEFAULT false,
  loop_limit integer NOT NULL DEFAULT 3 CHECK (loop_limit BETWEEN 1 AND 10),
  max_depth integer NOT NULL DEFAULT 8 CHECK (max_depth BETWEEN 1 AND 50),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE workflow_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id uuid NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
  position integer NOT NULL,
  name text NOT NULL,
  target_kind text NOT NULL CHECK (target_kind IN ('agent', 'role')),
  target text NOT NULL,
  prompt_template text NOT NULL,
  transition jsonb NOT NULL,
  approval_before boolean NOT NULL DEFAULT false,
  UNIQUE (workflow_id, position),
  UNIQUE (workflow_id, name)
);
CREATE TABLE workflow_instances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id uuid NOT NULL REFERENCES workflows(id),
  task_id uuid NOT NULL REFERENCES tasks(id),
  current_step_id uuid REFERENCES workflow_steps(id),
  current_run_id uuid REFERENCES runs(id),
  status text NOT NULL CHECK (status IN ('running', 'waiting', 'escalated', 'done', 'failed', 'cancelled')),
  reason text,
  error text,
  worktree text,
  loops jsonb NOT NULL DEFAULT '{}',
  depth integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workflow_id, task_id)
);
-- One open instance per task, across workflows.
CREATE UNIQUE INDEX workflow_instances_one_open ON workflow_instances(task_id)
  WHERE status IN ('running', 'waiting', 'escalated');
CREATE TABLE handoffs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  instance_id uuid NOT NULL REFERENCES workflow_instances(id) ON DELETE CASCADE,
  -- NULL only for the start; UNIQUE makes advancing from a run idempotent.
  from_run_id uuid UNIQUE REFERENCES runs(id),
  -- NULL = the workflow ended.
  to_step_id uuid REFERENCES workflow_steps(id),
  to_run_id uuid REFERENCES runs(id),
  reason text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX handoffs_one_start ON handoffs(instance_id) WHERE from_run_id IS NULL;
