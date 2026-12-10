DROP INDEX commands_pending_connection_test;
DELETE FROM commands WHERE type = 'connection.test';
ALTER TABLE connections DROP COLUMN last_error, DROP COLUMN checked_at, DROP COLUMN account_label;
