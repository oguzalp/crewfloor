-- #279: a step that pushes the branch and opens its pull request, without an agent.
ALTER TABLE workflow_steps DROP CONSTRAINT workflow_steps_target_kind_check;
ALTER TABLE workflow_steps ADD CONSTRAINT workflow_steps_target_kind_check
  CHECK (target_kind IN ('agent', 'role', 'open_pr', 'merge_gate', 'branch', 'parallel'));
