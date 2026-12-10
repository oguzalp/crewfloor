-- Scratch databases only: Notion token connections are deleted, their sources keep no connection.
UPDATE task_sources SET connection_id = NULL WHERE connection_id IN (SELECT id FROM connections WHERE kind = 'notion_token');
UPDATE agents SET connection_id = NULL WHERE connection_id IN (SELECT id FROM connections WHERE kind = 'notion_token');
DELETE FROM connections WHERE kind = 'notion_token';
ALTER TABLE connections DROP CONSTRAINT connections_kind_check;
ALTER TABLE connections ADD CONSTRAINT connections_kind_check CHECK (kind IN ('anthropic_key','openrouter_key','claude_local_login','codex_local_login','github_token','linear_key','jira_token','asana_token'));
