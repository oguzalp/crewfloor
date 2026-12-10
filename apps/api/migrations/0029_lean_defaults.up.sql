-- #144b: library skills available to every agent, per-agent opt-outs, and tools an agent never loads.
ALTER TABLE skills ADD COLUMN global boolean NOT NULL DEFAULT false;
ALTER TABLE agents ADD COLUMN extra_disabled_tools text[] NOT NULL DEFAULT '{}';
CREATE TABLE agent_disabled_skills (
  agent_id uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  skill_id uuid NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  PRIMARY KEY (agent_id, skill_id)
);
