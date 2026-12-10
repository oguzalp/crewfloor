-- The last on-demand health check of each MCP server, written by the host runner.
ALTER TABLE mcp_servers
  ADD COLUMN health text NOT NULL DEFAULT 'unknown' CHECK (health IN ('unknown','ok','error')),
  ADD COLUMN tools text[],
  ADD COLUMN checked_at timestamptz,
  ADD COLUMN last_error text,
  ADD COLUMN last_error_at timestamptz;
