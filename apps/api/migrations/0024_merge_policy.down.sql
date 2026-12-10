-- Fails while a merge_gate step exists: remove those steps first.
ALTER TABLE workflow_steps DROP CONSTRAINT workflow_steps_target_kind_check;
ALTER TABLE workflow_steps ADD CONSTRAINT workflow_steps_target_kind_check
  CHECK (target_kind IN ('agent', 'role'));
ALTER TABLE projects DROP COLUMN merge_method, DROP COLUMN merge_policy;
