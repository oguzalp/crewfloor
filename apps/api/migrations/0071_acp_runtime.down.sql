-- Refuses while ACP agents exist: archive or delete them first.
ALTER TABLE agents DROP CONSTRAINT agents_runtime_acp_agent_check;
ALTER TABLE agents DROP COLUMN acp_agent;
ALTER TABLE agents DROP CONSTRAINT agents_runtime_check;
ALTER TABLE agents ADD CONSTRAINT agents_runtime_check CHECK (runtime IN ('claude','codex','openrouter'));
