-- #46: a task's workflow waits until every task it depends on is done.
CREATE TABLE task_dependencies (
  task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  -- NULL until the referenced task is imported.
  depends_on_task_id uuid REFERENCES tasks(id) ON DELETE CASCADE,
  -- "#12" (GitHub), a Linear issue id, or a task id (local API).
  depends_on_ref text NOT NULL,
  PRIMARY KEY (task_id, depends_on_ref),
  CHECK (task_id <> depends_on_task_id)
);
CREATE INDEX task_dependencies_depends_on ON task_dependencies(depends_on_task_id);
