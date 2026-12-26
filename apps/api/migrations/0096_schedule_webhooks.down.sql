DROP TABLE schedule_deliveries;
-- A schedule without a time pattern cannot exist before this version; nothing else could start it.
DELETE FROM schedules WHERE next_at IS NULL;
ALTER TABLE schedules
  ALTER COLUMN next_at SET NOT NULL,
  DROP COLUMN webhook,
  DROP COLUMN webhook_secret,
  DROP COLUMN webhook_refused,
  DROP COLUMN webhook_refused_at;
