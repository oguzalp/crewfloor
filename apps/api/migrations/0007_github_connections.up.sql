-- A GitHub token connection names the host env var that holds a fine-grained PAT for a task source.
ALTER TABLE connections DROP CONSTRAINT connections_kind_check;
ALTER TABLE connections ADD CONSTRAINT connections_kind_check CHECK (kind IN ('anthropic_key','openrouter_key','claude_local_login','codex_local_login','github_token'));
