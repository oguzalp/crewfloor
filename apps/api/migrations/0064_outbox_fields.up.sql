-- #94: board edits of title, description and labels are written back to the tracker.
ALTER TABLE task_outbox DROP CONSTRAINT task_outbox_op_check;
ALTER TABLE task_outbox ADD CONSTRAINT task_outbox_op_check
  CHECK (op IN ('status', 'comment', 'link', 'fields'));
