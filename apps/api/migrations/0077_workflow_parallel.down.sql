-- Fails while a parallel step or a branch hand-off exists: remove those first.
DROP TABLE workflow_branch_runs;
DROP INDEX handoffs_one_start_branch;
DROP INDEX handoffs_one_start;
CREATE UNIQUE INDEX handoffs_one_start ON handoffs(instance_id) WHERE from_run_id IS NULL;
DROP INDEX handoffs_one_from_branch;
DROP INDEX handoffs_one_from;
ALTER TABLE handoffs ADD CONSTRAINT handoffs_from_run_id_key UNIQUE (from_run_id);
ALTER TABLE handoffs DROP COLUMN parallel_branch;
ALTER TABLE workflow_steps DROP COLUMN branches;
ALTER TABLE workflow_steps DROP CONSTRAINT workflow_steps_target_kind_check;
ALTER TABLE workflow_steps ADD CONSTRAINT workflow_steps_target_kind_check
  CHECK (target_kind IN ('agent', 'role', 'merge_gate', 'branch'));
