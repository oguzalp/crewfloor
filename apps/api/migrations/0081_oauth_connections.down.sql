-- Scratch databases only: OAuth connections are deleted, their users keep no connection.
DROP TABLE oauth_attempts;
UPDATE task_sources SET connection_id = NULL WHERE connection_id IN (SELECT id FROM connections WHERE credential_source = 'oauth');
UPDATE agents SET connection_id = NULL WHERE connection_id IN (SELECT id FROM connections WHERE credential_source = 'oauth');
DELETE FROM connections WHERE credential_source = 'oauth';
ALTER TABLE connections DROP CONSTRAINT connections_oauth_check;
ALTER TABLE connections DROP COLUMN token_expires_at, DROP COLUMN oauth_scopes, DROP COLUMN oauth_grant;
ALTER TABLE connections DROP CONSTRAINT connections_sealed_check;
ALTER TABLE connections ADD CONSTRAINT connections_sealed_check CHECK (credential_source <> 'sealed' OR (sealed_secret IS NOT NULL AND key_id IS NOT NULL AND credential_ref IS NULL));
ALTER TABLE connections DROP CONSTRAINT connections_credential_source_check;
ALTER TABLE connections ADD CONSTRAINT connections_credential_source_check CHECK (credential_source IN ('env','sealed'));
