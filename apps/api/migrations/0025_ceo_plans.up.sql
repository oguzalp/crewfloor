-- #51: the CEO proposes plans (tasks for agents and workflows); a project may auto-confirm them.
ALTER TABLE projects
  ADD COLUMN auto_confirm_plans boolean NOT NULL DEFAULT false,
  ADD COLUMN plan_task_limit integer NOT NULL DEFAULT 5 CHECK (plan_task_limit BETWEEN 1 AND 20);
CREATE TABLE ceo_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The CEO run that proposed it; NULL for an `@Name` message, which skips the CEO.
  run_id uuid UNIQUE REFERENCES runs(id),
  source text NOT NULL CHECK (source IN ('ceo', 'direct')),
  project_id uuid NOT NULL REFERENCES projects(id),
  message text NOT NULL,
  summary text NOT NULL DEFAULT '',
  tasks jsonb NOT NULL,
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'confirmed', 'dismissed', 'undone')),
  auto boolean NOT NULL DEFAULT false,
  -- Why a plan needs the confirm card although the project could auto-confirm (shown on the card).
  reason text,
  -- What confirming made: [{taskId, runId?, instanceId?, workflowId?}].
  created jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE INDEX ceo_plans_created ON ceo_plans(created_at DESC);
