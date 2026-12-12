-- Fails while a branch step exists: remove those steps first.
ALTER TABLE workflow_steps DROP CONSTRAINT workflow_steps_target_kind_check;
ALTER TABLE workflow_steps ADD CONSTRAINT workflow_steps_target_kind_check
  CHECK (target_kind IN ('agent', 'role', 'merge_gate'));
