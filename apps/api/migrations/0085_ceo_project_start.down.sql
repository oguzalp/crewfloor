-- Scratch databases only: question and blocked cards are deleted; hired agents and tasks stay.
DELETE FROM ceo_plans WHERE status IN ('answered', 'blocked') OR questions <> '[]';
ALTER TABLE ceo_plans DROP CONSTRAINT ceo_plans_status_check;
ALTER TABLE ceo_plans ADD CONSTRAINT ceo_plans_status_check
  CHECK (status IN ('proposed', 'confirmed', 'dismissed', 'undone'));
ALTER TABLE ceo_plans DROP COLUMN questions, DROP COLUMN hires, DROP COLUMN goal_id;
