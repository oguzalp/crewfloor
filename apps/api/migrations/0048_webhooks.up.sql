-- #68 (68a): signed inbound tracker deliveries; the payload is only a hint of which tasks changed.
ALTER TABLE task_sources
  -- Sealed with CREWFLOOR_SECRET_KEY (AES-256-GCM, the source id as AAD); never returned.
  ADD COLUMN webhook_secret bytea,
  ADD COLUMN webhook_secret_set_at timestamptz,
  -- Notion's verification_token from its handshake, sealed; shown to the admin, never the secret.
  ADD COLUMN webhook_pending_token bytea,
  ADD COLUMN webhook_last_at timestamptz,
  ADD COLUMN webhook_status text
    CHECK (webhook_status IN ('ok', 'bad_signature', 'stale', 'no_secret')),
  -- Last verified delivery; within 24 h polling slows to 30 min.
  ADD COLUMN webhook_ok_at timestamptz;
-- One row per delivery: dedups retries, and queues its ids until the next sync takes them.
CREATE TABLE task_source_deliveries (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  source_id uuid NOT NULL REFERENCES task_sources(id) ON DELETE CASCADE,
  delivery_id text NOT NULL CHECK (char_length(delivery_id) BETWEEN 1 AND 200),
  external_ids text[] NOT NULL DEFAULT '{}',
  received_at timestamptz NOT NULL DEFAULT now(),
  consumed_at timestamptz,
  PRIMARY KEY (source_id, delivery_id)
);
CREATE INDEX task_source_deliveries_pending ON task_source_deliveries (source_id)
  WHERE consumed_at IS NULL;
