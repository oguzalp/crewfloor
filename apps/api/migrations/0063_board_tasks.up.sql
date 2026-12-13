-- #93: board tasks are editable for every source. `synced` keeps the tracker's last imported
-- title, description and labels, so a sync updates a field only while the board has not changed it.
ALTER TABLE tasks ADD COLUMN synced jsonb;
UPDATE tasks t SET synced = jsonb_build_object('title', t.title, 'description', t.description,
    'labels', to_jsonb(t.labels))
  FROM task_sources s WHERE s.id = t.source_id AND s.kind <> 'local';
-- #93: a batch without a source runs over every task on the board; max_tasks stops it after N.
ALTER TABLE batches ALTER COLUMN source_id DROP NOT NULL;
ALTER TABLE batches ADD COLUMN max_tasks integer CHECK (max_tasks > 0);
