-- Scratch databases only: sealed connections are deleted, their users keep no connection.
UPDATE task_sources SET connection_id = NULL WHERE connection_id IN (SELECT id FROM connections WHERE credential_source = 'sealed');
UPDATE agents SET connection_id = NULL WHERE connection_id IN (SELECT id FROM connections WHERE credential_source = 'sealed');
DELETE FROM connections WHERE credential_source = 'sealed';
ALTER TABLE connections DROP CONSTRAINT connections_sealed_check;
ALTER TABLE connections DROP COLUMN secret_hint, DROP COLUMN key_id, DROP COLUMN sealed_secret, DROP COLUMN credential_source;
