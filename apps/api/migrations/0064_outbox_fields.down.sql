DELETE FROM task_outbox WHERE op = 'fields';
ALTER TABLE task_outbox DROP CONSTRAINT task_outbox_op_check;
ALTER TABLE task_outbox ADD CONSTRAINT task_outbox_op_check
  CHECK (op IN ('status', 'comment', 'link'));
