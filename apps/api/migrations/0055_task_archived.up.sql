-- An archived task leaves the board, triggers and batches; its runs and history stay.
ALTER TABLE tasks ADD COLUMN archived_at timestamptz;
CREATE INDEX tasks_unarchived ON tasks (created_at DESC) WHERE archived_at IS NULL;
