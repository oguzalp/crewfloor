-- Older code knows no Salesforce app: it goes with its access.
DELETE FROM agent_mcp_grants WHERE server_id IN (SELECT id FROM mcp_servers WHERE app = 'salesforce');
DELETE FROM department_mcp_grants WHERE server_id IN (SELECT id FROM mcp_servers WHERE app = 'salesforce');
DELETE FROM mcp_servers WHERE app = 'salesforce';
ALTER TABLE mcp_servers DROP COLUMN app_options;
