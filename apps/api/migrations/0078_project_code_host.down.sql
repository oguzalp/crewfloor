-- Scratch databases only: GitLab token connections are deleted.
ALTER TABLE projects DROP COLUMN code_host_connection_id;
UPDATE task_sources SET connection_id = NULL WHERE connection_id IN (SELECT id FROM connections WHERE kind = 'gitlab_token');
UPDATE agents SET connection_id = NULL WHERE connection_id IN (SELECT id FROM connections WHERE kind = 'gitlab_token');
DELETE FROM connections WHERE kind = 'gitlab_token';
ALTER TABLE connections DROP CONSTRAINT connections_kind_check;
ALTER TABLE connections ADD CONSTRAINT connections_kind_check CHECK (kind IN ('anthropic_key','openrouter_key','claude_local_login','codex_local_login','github_token','linear_key','jira_token','asana_token','notion_token'));
