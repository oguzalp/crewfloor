-- #191: short notes an agent gets at the start of every new run in one project.
CREATE TABLE agent_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  text text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 300),
  -- `waiting`: suggested by the agent and in no run until a person keeps it.
  state text NOT NULL CHECK (state IN ('waiting', 'kept')),
  -- A suggestion that is a better text for this kept note.
  replaces uuid REFERENCES agent_notes(id) ON DELETE SET NULL,
  -- The run that suggested the text; NULL when a person wrote it. Deleting a run keeps the note.
  run_id uuid REFERENCES runs(id) ON DELETE SET NULL,
  -- NULL when the agent wrote it.
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_by uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_notes_agent_project ON agent_notes (agent_id, project_id, state);
CREATE INDEX agent_notes_run ON agent_notes (run_id);
ALTER TABLE agents ADD COLUMN suggest_notes boolean NOT NULL DEFAULT true;
