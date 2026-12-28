ALTER TABLE tasks DROP COLUMN priority;
UPDATE tasks SET synced = synced - 'priority' WHERE synced ? 'priority';
