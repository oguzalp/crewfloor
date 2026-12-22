-- #156: a CEO plan may run a goal instead of listing tasks. `goal` = {goalId, title, workflowId,
-- maxParallel} and `tasks` stays []; `batch_id` = the batch that confirming started.
ALTER TABLE ceo_plans
  ADD COLUMN goal jsonb,
  ADD COLUMN batch_id uuid REFERENCES batches(id) ON DELETE SET NULL;
