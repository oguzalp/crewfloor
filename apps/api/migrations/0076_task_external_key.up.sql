-- #136: the source's own key for a task (Linear ALP-12, GitHub #12, Jira KEY-12); NULL for
-- local tasks and sources without one. The CEO matches it against the user's message.
ALTER TABLE tasks ADD COLUMN external_key text;
CREATE INDEX tasks_external_key ON tasks (lower(external_key)) WHERE external_key IS NOT NULL;
UPDATE tasks t SET external_key = '#' || t.external_id
  FROM task_sources ts WHERE ts.id = t.source_id AND ts.kind = 'github' AND t.external_id IS NOT NULL;
-- Linear and Jira keys arrive with the next full pass, the one a saved filter starts.
UPDATE task_sources SET cursor = NULL, next_sync_at = now() WHERE kind IN ('linear', 'jira');
