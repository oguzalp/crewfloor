-- Scratch databases only: GitHub App connections are deleted (projects drop the reference).
UPDATE task_sources SET connection_id = NULL WHERE connection_id IN (SELECT id FROM connections WHERE kind = 'github_app');
UPDATE agents SET connection_id = NULL WHERE connection_id IN (SELECT id FROM connections WHERE kind = 'github_app');
DELETE FROM connections WHERE kind = 'github_app';
ALTER TABLE connections DROP CONSTRAINT connections_kind_check;
ALTER TABLE connections ADD CONSTRAINT connections_kind_check CHECK (kind IN ('anthropic_key','openrouter_key','claude_local_login','codex_local_login','github_token','linear_key','jira_token','asana_token','notion_token','gitlab_token','bitbucket_token'));
ALTER TABLE connections DROP COLUMN app_id;
