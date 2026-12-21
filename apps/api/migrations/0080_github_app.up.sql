-- #8: GitHub App connections: the secret is the App's private key, app_id its App ID.
ALTER TABLE connections ADD COLUMN app_id text;
ALTER TABLE connections DROP CONSTRAINT connections_kind_check;
ALTER TABLE connections ADD CONSTRAINT connections_kind_check CHECK (kind IN ('anthropic_key','openrouter_key','claude_local_login','codex_local_login','github_token','linear_key','jira_token','asana_token','notion_token','gitlab_token','bitbucket_token','github_app'));
