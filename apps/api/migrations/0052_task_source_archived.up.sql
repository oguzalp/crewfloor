-- #287: an archived tracker stops syncing, webhooks and write-back; its imported tasks stay.
ALTER TABLE task_sources ADD COLUMN archived_at timestamptz;
