-- #139: a parallel step runs 2 to 5 branches at once and goes on when all of them have ended.
ALTER TABLE workflow_steps DROP CONSTRAINT workflow_steps_target_kind_check;
ALTER TABLE workflow_steps ADD CONSTRAINT workflow_steps_target_kind_check
  CHECK (target_kind IN ('agent', 'role', 'merge_gate', 'branch', 'parallel'));
ALTER TABLE workflow_steps ADD COLUMN branches jsonb;

-- A hand-off into a branch names it. One run hands off once, except into the branches of a
-- parallel step: then once per branch.
ALTER TABLE handoffs ADD COLUMN parallel_branch text;
ALTER TABLE handoffs DROP CONSTRAINT handoffs_from_run_id_key;
CREATE UNIQUE INDEX handoffs_one_from ON handoffs(from_run_id) WHERE parallel_branch IS NULL;
CREATE UNIQUE INDEX handoffs_one_from_branch ON handoffs(from_run_id, parallel_branch) WHERE parallel_branch IS NOT NULL;
DROP INDEX handoffs_one_start;
CREATE UNIQUE INDEX handoffs_one_start ON handoffs(instance_id) WHERE from_run_id IS NULL AND parallel_branch IS NULL;
CREATE UNIQUE INDEX handoffs_one_start_branch ON handoffs(instance_id, parallel_branch)
  WHERE from_run_id IS NULL AND parallel_branch IS NOT NULL;

-- The current run of each branch per visit of a parallel step. A visit is the instance's hand-off
-- depth when the step started; running a branch again in the same visit replaces its run.
CREATE TABLE workflow_branch_runs (
  instance_id uuid NOT NULL REFERENCES workflow_instances(id) ON DELETE CASCADE,
  step_id uuid NOT NULL REFERENCES workflow_steps(id),
  depth integer NOT NULL,
  branch text NOT NULL,
  position integer NOT NULL,
  run_id uuid NOT NULL UNIQUE REFERENCES runs(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (instance_id, step_id, depth, branch)
);
