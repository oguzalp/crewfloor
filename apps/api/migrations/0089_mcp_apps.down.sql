-- Apps and their access are deleted: older code would call them without their sign-in.
DELETE FROM oauth_attempts WHERE mcp_server_id IS NOT NULL;
ALTER TABLE oauth_attempts DROP COLUMN mcp_server_id, DROP COLUMN allow_changes;
DELETE FROM agent_mcp_grants WHERE server_id IN (SELECT id FROM mcp_servers WHERE app IS NOT NULL);
DELETE FROM department_mcp_grants WHERE server_id IN (SELECT id FROM mcp_servers WHERE app IS NOT NULL);
DELETE FROM mcp_servers WHERE app IS NOT NULL;
ALTER TABLE mcp_servers DROP CONSTRAINT mcp_servers_app_check;
ALTER TABLE mcp_servers DROP COLUMN app, DROP COLUMN client_secret, DROP COLUMN client_key_id,
  DROP COLUMN sealed_secret, DROP COLUMN key_id, DROP COLUMN oauth_grant, DROP COLUMN oauth_scopes,
  DROP COLUMN token_expires_at, DROP COLUMN account_label, DROP COLUMN allow_changes;
