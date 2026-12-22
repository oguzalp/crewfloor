-- #158: the CEO starts a new project. `goal_id` = the goal its tasks are linked to. `hires` =
-- [{key, template, name, agentId?}], hired when the plan is confirmed. `questions` =
-- [{question, options, answer?}]: the CEO asks before it plans. `answered` = a new CEO run has the
-- answers; `blocked` = the CEO could not plan, `reason` says why, and it can be tried again.
ALTER TABLE ceo_plans
  ADD COLUMN goal_id uuid REFERENCES goals(id) ON DELETE SET NULL,
  ADD COLUMN hires jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN questions jsonb NOT NULL DEFAULT '[]';
ALTER TABLE ceo_plans DROP CONSTRAINT ceo_plans_status_check;
ALTER TABLE ceo_plans ADD CONSTRAINT ceo_plans_status_check
  CHECK (status IN ('proposed', 'confirmed', 'dismissed', 'undone', 'answered', 'blocked'));
