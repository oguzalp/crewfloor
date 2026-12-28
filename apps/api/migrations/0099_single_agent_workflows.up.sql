-- #222: a workflow Run goal made so that one agent does the tasks. One per project and agent; its
-- finished tasks wait in review. NULL = a workflow a person made or edited.
ALTER TABLE workflows ADD COLUMN single_agent_id uuid REFERENCES agents(id);
CREATE UNIQUE INDEX workflows_single_agent ON workflows(project_id, single_agent_id)
  WHERE single_agent_id IS NOT NULL;
