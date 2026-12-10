-- Scratch databases only: Linear key connections are deleted, their sources keep no connection.
UPDATE task_sources SET connection_id = NULL WHERE connection_id IN (SELECT id FROM connections WHERE kind = 'linear_key');
UPDATE agents SET connection_id = NULL WHERE connection_id IN (SELECT id FROM connections WHERE kind = 'linear_key');
DELETE FROM connections WHERE kind = 'linear_key';
ALTER TABLE connections DROP CONSTRAINT connections_kind_check;
ALTER TABLE connections ADD CONSTRAINT connections_kind_check CHECK (kind IN ('anthropic_key','openrouter_key','claude_local_login','codex_local_login','github_token'));
