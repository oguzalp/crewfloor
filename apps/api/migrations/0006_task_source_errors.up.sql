-- The last sync failure of a source, kept until a page applies successfully.
ALTER TABLE task_sources ADD COLUMN last_error text, ADD COLUMN last_error_at timestamptz;
