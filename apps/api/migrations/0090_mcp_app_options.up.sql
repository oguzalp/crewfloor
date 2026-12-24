-- #174: which Salesforce org and server an app uses.
ALTER TABLE mcp_servers ADD COLUMN app_options jsonb NOT NULL DEFAULT '{}';
