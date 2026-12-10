-- Imported tracker tasks stay as plain tasks: runs.task_id may reference them.
DROP TABLE task_outbox;
ALTER TABLE tasks DROP COLUMN source_id, DROP COLUMN external_id, DROP COLUMN external_url, DROP COLUMN synced_at;
DROP TABLE task_sources;
