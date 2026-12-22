-- #9: OAuth connections. The tokens are sealed to the runner key like a pasted key.
ALTER TABLE connections DROP CONSTRAINT connections_credential_source_check;
ALTER TABLE connections ADD CONSTRAINT connections_credential_source_check CHECK (credential_source IN ('env','sealed','oauth'));
ALTER TABLE connections DROP CONSTRAINT connections_sealed_check;
ALTER TABLE connections ADD CONSTRAINT connections_sealed_check CHECK (credential_source = 'env' OR (sealed_secret IS NOT NULL AND key_id IS NOT NULL AND credential_ref IS NULL));
-- oauth_grant names one authorization: a refresh keeps it, reconnecting makes a new one.
ALTER TABLE connections ADD COLUMN oauth_grant uuid;
ALTER TABLE connections ADD COLUMN oauth_scopes text;
ALTER TABLE connections ADD COLUMN token_expires_at timestamptz;
ALTER TABLE connections ADD CONSTRAINT connections_oauth_check CHECK ((credential_source = 'oauth') = (oauth_grant IS NOT NULL));
CREATE TABLE oauth_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  status text NOT NULL DEFAULT 'starting' CHECK (status IN ('starting','waiting','exchanging','done','failed')),
  state text UNIQUE,
  authorize_url text,
  connection_id uuid REFERENCES connections(id) ON DELETE CASCADE,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
