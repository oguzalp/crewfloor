-- #269: a setup code, used once within 15 minutes, that a runner's machine trades for its token.
ALTER TABLE runners ADD COLUMN setup_code_hash text UNIQUE;
ALTER TABLE runners ADD COLUMN setup_expires_at timestamptz;
