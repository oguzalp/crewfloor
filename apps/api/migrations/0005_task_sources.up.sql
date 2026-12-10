-- Every task belongs to a task source; local tasks belong to the seeded 'Local' source.
CREATE TABLE task_sources(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  kind text NOT NULL,
  config jsonb NOT NULL DEFAULT '{}',
  -- Credential reference: the connection names the host env var. NULL for local.
  connection_id uuid REFERENCES connections(id),
  cursor text,
  -- Also the lease: set to now() + 10 minutes when a sync command is sent.
  next_sync_at timestamptz NOT NULL DEFAULT now(),
  synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now());
INSERT INTO task_sources(id, name, kind) VALUES ('00000000-0000-0000-0000-000000000001', 'Local', 'local') ON CONFLICT DO NOTHING;
-- A constant default fills existing rows, so every existing and new local task joins 'Local'.
ALTER TABLE tasks
  ADD COLUMN source_id uuid NOT NULL DEFAULT '00000000-0000-0000-0000-000000000001' REFERENCES task_sources(id),
  ADD COLUMN external_id text,
  ADD COLUMN external_url text,
  ADD COLUMN synced_at timestamptz;
-- NULL external_id (local tasks) never collides.
CREATE UNIQUE INDEX tasks_source_external ON tasks(source_id, external_id);
CREATE TABLE task_outbox(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  op text NOT NULL CHECK (op IN ('status', 'comment', 'link')),
  payload jsonb NOT NULL,
  -- Idempotency key for comment and link; NULL for status, which coalesces instead.
  key text UNIQUE,
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  done_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX task_outbox_pending_status ON task_outbox(task_id) WHERE op = 'status' AND done_at IS NULL;
