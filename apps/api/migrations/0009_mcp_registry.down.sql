-- Agent grants go back to server names; department grants are lost (scratch databases only).
ALTER TABLE agent_mcp_grants ADD COLUMN server text;
UPDATE agent_mcp_grants g SET server = m.name FROM mcp_servers m WHERE m.id = g.server_id;
ALTER TABLE agent_mcp_grants DROP CONSTRAINT agent_mcp_grants_pkey, DROP COLUMN server_id,
  ALTER COLUMN server SET NOT NULL, ADD PRIMARY KEY (agent_id, server);
DROP TABLE department_mcp_grants, mcp_servers;
