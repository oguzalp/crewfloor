ALTER TABLE batches DROP COLUMN max_tasks;
DELETE FROM batch_items WHERE batch_id IN (SELECT id FROM batches WHERE source_id IS NULL);
DELETE FROM batches WHERE source_id IS NULL;
ALTER TABLE batches ALTER COLUMN source_id SET NOT NULL;
ALTER TABLE tasks DROP COLUMN synced;
