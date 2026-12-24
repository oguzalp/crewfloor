-- #174: apps reached over MCP. Their OAuth client and tokens are sealed to the runner key.
ALTER TABLE mcp_servers ADD COLUMN app text;
ALTER TABLE mcp_servers ADD COLUMN client_secret bytea;
ALTER TABLE mcp_servers ADD COLUMN client_key_id text;
ALTER TABLE mcp_servers ADD COLUMN sealed_secret bytea;
ALTER TABLE mcp_servers ADD COLUMN key_id text;
-- One authorization: a refresh keeps it, reconnecting makes a new one.
ALTER TABLE mcp_servers ADD COLUMN oauth_grant uuid;
ALTER TABLE mcp_servers ADD COLUMN oauth_scopes text;
ALTER TABLE mcp_servers ADD COLUMN token_expires_at timestamptz;
ALTER TABLE mcp_servers ADD COLUMN account_label text;
ALTER TABLE mcp_servers ADD COLUMN allow_changes boolean NOT NULL DEFAULT false;
ALTER TABLE mcp_servers ADD CONSTRAINT mcp_servers_app_check CHECK (
  (app IS NOT NULL OR (client_secret IS NULL AND sealed_secret IS NULL AND oauth_grant IS NULL))
  AND (client_secret IS NULL) = (client_key_id IS NULL)
  AND (sealed_secret IS NULL) = (key_id IS NULL)
);
ALTER TABLE oauth_attempts ADD COLUMN mcp_server_id uuid REFERENCES mcp_servers(id) ON DELETE CASCADE;
ALTER TABLE oauth_attempts ADD COLUMN allow_changes boolean NOT NULL DEFAULT false;
