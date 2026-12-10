-- #144a: Claude Code plugins installed on the runner host (reported by the runner) and who
-- may use them. Light plugins (skills, subagents, commands) can be available to every agent;
-- heavy ones (hooks or MCP servers) load only with an agent or department grant.
CREATE TABLE host_plugins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  marketplace text NOT NULL,
  version text,
  path text NOT NULL,
  contents jsonb NOT NULL,
  heavy boolean NOT NULL,
  -- false once the latest report no longer lists it; grants are kept for a reinstall.
  installed boolean NOT NULL DEFAULT true,
  enabled boolean NOT NULL DEFAULT true,
  global boolean NOT NULL DEFAULT true,
  seen_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (name, marketplace)
);
CREATE TABLE agent_plugins (
  agent_id uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  plugin_id uuid NOT NULL REFERENCES host_plugins(id) ON DELETE CASCADE,
  PRIMARY KEY (agent_id, plugin_id)
);
CREATE TABLE department_plugins (
  department_id uuid NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  plugin_id uuid NOT NULL REFERENCES host_plugins(id) ON DELETE CASCADE,
  PRIMARY KEY (department_id, plugin_id)
);
CREATE TABLE agent_disabled_plugins (
  agent_id uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  plugin_id uuid NOT NULL REFERENCES host_plugins(id) ON DELETE CASCADE,
  PRIMARY KEY (agent_id, plugin_id)
);
