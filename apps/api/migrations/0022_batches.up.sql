-- #133: a batch turns a filtered backlog into a queue of workflow instances.
ALTER TABLE tasks ADD COLUMN labels text[] NOT NULL DEFAULT '{}', ADD COLUMN milestone integer;
-- Labels and milestones were not stored before: the next GitHub pass re-reads every open issue,
-- so an excluded label (`manual`) is known before a batch can pick the issue.
UPDATE task_sources SET cursor = NULL WHERE kind = 'github';
CREATE TABLE batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  source_id uuid NOT NULL REFERENCES task_sources(id),
  filter jsonb NOT NULL DEFAULT '{}',
  project_id uuid NOT NULL REFERENCES projects(id),
  workflow_id uuid NOT NULL REFERENCES workflows(id),
  max_parallel integer NOT NULL DEFAULT 2 CHECK (max_parallel BETWEEN 1 AND 10),
  max_escalations integer NOT NULL DEFAULT 2 CHECK (max_escalations BETWEEN 1 AND 20),
  exclude_labels text[] NOT NULL DEFAULT '{manual,gate}',
  -- draft = previewed, not started.
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'running', 'paused', 'done', 'cancelled')),
  pause_reason text,
  -- Escalations since the start or the last resume; reaching max_escalations pauses the batch.
  escalations integer NOT NULL DEFAULT 0,
  -- Why the last batch-advance job failed (redacted); cleared by the next successful one.
  last_error text,
  last_error_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  ended_at timestamptz
);
CREATE TABLE batch_items (
  batch_id uuid NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  position integer NOT NULL,
  instance_id uuid REFERENCES workflow_instances(id),
  status text NOT NULL
    CHECK (status IN ('pending', 'waiting', 'running', 'done', 'escalated', 'skipped')),
  reason text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (batch_id, task_id)
);
CREATE INDEX batch_items_task ON batch_items(task_id);
