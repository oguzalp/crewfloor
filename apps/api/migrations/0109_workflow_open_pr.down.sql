-- Fails while a step that opens a pull request exists: remove those first.
ALTER TABLE workflow_steps DROP CONSTRAINT workflow_steps_target_kind_check;
ALTER TABLE workflow_steps ADD CONSTRAINT workflow_steps_target_kind_check
  CHECK (target_kind IN ('agent', 'role', 'merge_gate', 'branch', 'parallel'));
