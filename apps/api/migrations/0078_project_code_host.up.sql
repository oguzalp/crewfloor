-- #75: GitLab access tokens (gitlab.com, or a self-managed server in base_url) for the merge gate.
ALTER TABLE connections DROP CONSTRAINT connections_kind_check;
ALTER TABLE connections ADD CONSTRAINT connections_kind_check CHECK (kind IN ('anthropic_key','openrouter_key','claude_local_login','codex_local_login','github_token','linear_key','jira_token','asana_token','notion_token','gitlab_token'));
-- The connection the merge gate uses for this project's pull/merge requests when the task has no
-- GitHub source; NULL = the runner host's GITHUB_TOKEN / GITLAB_TOKEN, as before.
ALTER TABLE projects ADD COLUMN code_host_connection_id uuid
  REFERENCES connections(id) ON DELETE SET NULL;
