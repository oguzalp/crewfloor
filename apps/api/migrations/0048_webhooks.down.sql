DROP TABLE task_source_deliveries;
ALTER TABLE task_sources
  DROP COLUMN webhook_secret,
  DROP COLUMN webhook_secret_set_at,
  DROP COLUMN webhook_pending_token,
  DROP COLUMN webhook_last_at,
  DROP COLUMN webhook_status,
  DROP COLUMN webhook_ok_at;
