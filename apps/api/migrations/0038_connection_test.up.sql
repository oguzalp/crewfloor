-- Test connection (#219): the provider's answer to "who am I", or a one-line, token-free error.
ALTER TABLE connections ADD COLUMN account_label text, ADD COLUMN checked_at timestamptz, ADD COLUMN last_error text;
-- One pending test per connection: a second click while the first waits adds nothing.
CREATE UNIQUE INDEX commands_pending_connection_test ON commands ((payload->>'connectionId'))
  WHERE type = 'connection.test' AND status = 'pending';
