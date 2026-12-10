-- #220: tracker comments of a task, read whole each sync. A comment gone from a complete thread
-- keeps its row with `deleted_at`; `origin = crewfloor` marks the ones Crewfloor posted itself.
CREATE TABLE task_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  external_id text NOT NULL,
  author text NOT NULL,
  body text NOT NULL CHECK (length(body) <= 30000),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  origin text NOT NULL DEFAULT 'tracker' CHECK (origin IN ('tracker', 'crewfloor')),
  deleted_at timestamptz,
  UNIQUE (task_id, external_id)
);
CREATE INDEX task_comments_thread ON task_comments(task_id, created_at);
