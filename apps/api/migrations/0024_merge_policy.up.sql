-- #49: per-project merge policy and method; workflows get a built-in `merge_gate` step kind.
ALTER TABLE projects
  ADD COLUMN merge_policy text NOT NULL DEFAULT 'auto_after_review'
    CHECK (merge_policy IN ('auto_after_review', 'human')),
  ADD COLUMN merge_method text NOT NULL DEFAULT 'squash'
    CHECK (merge_method IN ('squash', 'merge', 'rebase'));
ALTER TABLE workflow_steps DROP CONSTRAINT workflow_steps_target_kind_check;
ALTER TABLE workflow_steps ADD CONSTRAINT workflow_steps_target_kind_check
  CHECK (target_kind IN ('agent', 'role', 'merge_gate'));
