-- #103: the models a provider lists for a runtime and connection, cached between refreshes.
-- `key` is `<runtime>:<connection id | local>`; a failed refresh keeps `models` and sets `last_error`.
CREATE TABLE model_catalogs (
  key text PRIMARY KEY,
  runtime text NOT NULL,
  connection_id uuid REFERENCES connections(id) ON DELETE CASCADE,
  models jsonb NOT NULL DEFAULT '[]'::jsonb,
  fetched_at timestamptz,
  last_error text,
  checked_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- One pending refresh per catalog: a second open or click while the first waits adds nothing.
CREATE UNIQUE INDEX commands_pending_models_list ON commands ((payload->>'key'))
  WHERE type = 'models.list' AND status = 'pending';
