-- #179: webhooks that tell a person about approvals, failed runs and finished work.
CREATE TABLE notification_channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  format text NOT NULL CHECK (format IN ('slack', 'ntfy', 'json')),
  -- Sealed with CREWFLOOR_SECRET_KEY: the address can hold a secret.
  address bytea NOT NULL,
  events text[] NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  -- Nothing older than this is sent, so turning a webhook on sends nothing old.
  active_since timestamptz NOT NULL DEFAULT now(),
  last_sent_at timestamptz,
  last_error text,
  last_error_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE notification_deliveries (
  channel_id uuid NOT NULL REFERENCES notification_channels(id) ON DELETE CASCADE,
  event text NOT NULL,
  item_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'sending', 'sent', 'skipped', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  next_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (channel_id, event, item_id)
);
CREATE INDEX notification_deliveries_open ON notification_deliveries(channel_id) WHERE state IN ('pending', 'sending');
