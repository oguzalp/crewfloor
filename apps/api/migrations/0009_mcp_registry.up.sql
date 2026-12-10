-- MCP registry: grants point at configured servers instead of free-text names.
-- Env and header values never live here: *_refs map a name to a host environment variable.
CREATE TABLE mcp_servers(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 200),
  transport text NOT NULL DEFAULT 'stdio' CHECK (transport IN ('stdio','http')),
  command text,
  args text[] NOT NULL DEFAULT '{}',
  url text,
  env_refs jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(env_refs)='object'),
  header_refs jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(header_refs)='object'),
  bearer_token_ref text,
  enabled boolean NOT NULL DEFAULT true,
  source text NOT NULL DEFAULT 'manual',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- One placeholder per existing grant name (no command yet), so F0 .mcp.json lookups keep working.
INSERT INTO mcp_servers(name, source) SELECT DISTINCT server, 'migrated' FROM agent_mcp_grants ON CONFLICT (name) DO NOTHING;
ALTER TABLE agent_mcp_grants ADD COLUMN server_id uuid REFERENCES mcp_servers(id);
UPDATE agent_mcp_grants g SET server_id = m.id FROM mcp_servers m WHERE m.name = g.server;
ALTER TABLE agent_mcp_grants DROP CONSTRAINT agent_mcp_grants_pkey, DROP COLUMN server,
  ALTER COLUMN server_id SET NOT NULL, ADD PRIMARY KEY (agent_id, server_id);
CREATE TABLE department_mcp_grants(
  department_id uuid NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  server_id uuid NOT NULL REFERENCES mcp_servers(id),
  tools text[],
  PRIMARY KEY (department_id, server_id)
);
