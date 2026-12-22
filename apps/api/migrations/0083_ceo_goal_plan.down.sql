-- Scratch databases only: plans that ran a goal are deleted; their batches stay.
DELETE FROM ceo_plans WHERE goal IS NOT NULL;
ALTER TABLE ceo_plans DROP COLUMN batch_id, DROP COLUMN goal;
