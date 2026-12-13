-- #83: a write made with a personal API token records which token.
ALTER TABLE audit_log ADD COLUMN api_token_id uuid REFERENCES api_tokens(id) ON DELETE SET NULL;
