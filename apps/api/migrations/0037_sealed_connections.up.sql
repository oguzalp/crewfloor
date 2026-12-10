-- Sealed credentials (#219): a pasted key is stored only as ciphertext the runner's private key opens.
ALTER TABLE connections ADD COLUMN credential_source text NOT NULL DEFAULT 'env' CHECK (credential_source IN ('env','sealed'));
ALTER TABLE connections ADD COLUMN sealed_secret bytea;
ALTER TABLE connections ADD COLUMN key_id text;
ALTER TABLE connections ADD COLUMN secret_hint text;
ALTER TABLE connections ADD CONSTRAINT connections_sealed_check CHECK (credential_source <> 'sealed' OR (sealed_secret IS NOT NULL AND key_id IS NOT NULL AND credential_ref IS NULL));
