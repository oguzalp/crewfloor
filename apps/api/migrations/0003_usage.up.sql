-- Append-only: a price change is a new row with a later valid_from, never an update.
CREATE TABLE price_book(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  model_id text NOT NULL,
  valid_from timestamptz NOT NULL,
  input_usd_per_mtok numeric(12,6) NOT NULL CHECK (input_usd_per_mtok >= 0),
  output_usd_per_mtok numeric(12,6) NOT NULL CHECK (output_usd_per_mtok >= 0),
  cache_write_usd_per_mtok numeric(12,6) NOT NULL CHECK (cache_write_usd_per_mtok >= 0),
  cache_read_usd_per_mtok numeric(12,6) NOT NULL CHECK (cache_read_usd_per_mtok >= 0),
  source text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(model_id, valid_from)
);
-- No foreign key to events: event retention never removes recorded usage.
CREATE TABLE run_usage(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES runs(id),
  source text NOT NULL,
  model text NOT NULL,
  input_tokens bigint NOT NULL,
  output_tokens bigint NOT NULL,
  cache_write_tokens bigint,
  cache_read_tokens bigint,
  reported jsonb NOT NULL,
  price_book_id uuid REFERENCES price_book(id),
  cost_usd numeric(14,6),
  provider_cost_usd numeric(14,6),
  billing text NOT NULL CHECK (billing IN ('api','estimated')),
  event_id uuid NOT NULL,
  event_sequence integer NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(run_id, source, model)
);
CREATE INDEX run_usage_source_model ON run_usage(source, model);
