-- #122: a chat thread with one agent; each message is a normal run that continues the thread.
CREATE TABLE conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id uuid NOT NULL REFERENCES agents(id),
  project_id uuid NOT NULL REFERENCES projects(id),
  title text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE INDEX conversations_agent ON conversations(agent_id, updated_at DESC);
ALTER TABLE runs
  ADD COLUMN conversation_id uuid REFERENCES conversations(id),
  -- The root agent's final text, stored at the terminal status so it outlives event retention.
  ADD COLUMN reply text;
CREATE INDEX runs_conversation ON runs(conversation_id, created_at) WHERE conversation_id IS NOT NULL;
