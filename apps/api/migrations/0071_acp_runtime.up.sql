-- #114: agents on an Agent Client Protocol coding agent (runtime 'acp'); acp_agent names which one.
ALTER TABLE agents DROP CONSTRAINT agents_runtime_check;
ALTER TABLE agents ADD CONSTRAINT agents_runtime_check CHECK (runtime IN ('claude','codex','openrouter','acp'));
ALTER TABLE agents ADD COLUMN acp_agent text CHECK (acp_agent IN ('opencode'));
ALTER TABLE agents ADD CONSTRAINT agents_runtime_acp_agent_check CHECK ((runtime = 'acp') = (acp_agent IS NOT NULL));
