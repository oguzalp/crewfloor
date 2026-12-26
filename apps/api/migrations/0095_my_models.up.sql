-- #204: the models this workspace works with. Pickers show them first and prices are kept for them.
CREATE TABLE workspace_models (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL CHECK (provider IN ('anthropic', 'openai', 'openrouter')),
  model_id text NOT NULL CHECK (char_length(model_id) BETWEEN 1 AND 200),
  name text,
  added_by text NOT NULL CHECK (added_by IN ('person', 'agent', 'run')),
  -- A price that changed a lot and waits for a person: {rates, source, at, kept}. `kept` = declined.
  held_price jsonb,
  price_checked_at timestamptz,
  -- Kept as a row, so a run on a removed model does not bring it back.
  removed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, model_id)
);
INSERT INTO workspace_models (provider, model_id, added_by)
SELECT DISTINCT provider, model, 'agent' FROM (
  SELECT CASE
      WHEN a.runtime = 'openrouter' OR (a.runtime = 'claude' AND c.kind = 'openrouter_key') THEN 'openrouter'
      WHEN a.runtime = 'claude' THEN 'anthropic'
      WHEN a.runtime = 'codex' THEN 'openai'
    END AS provider, m.model
  FROM agents a LEFT JOIN connections c ON c.id = a.connection_id
  CROSS JOIN LATERAL (SELECT a.model UNION SELECT s.model FROM agent_subagents s WHERE s.agent_id = a.id) m(model)
  WHERE a.archived_at IS NULL
) used WHERE provider IS NOT NULL AND model <> '' AND model <> 'inherit';
-- Who set a price: a person's is never replaced by the sync.
ALTER TABLE price_book ADD COLUMN origin text NOT NULL DEFAULT 'person'
  CHECK (origin IN ('seed', 'sync', 'person'));
-- A person's price could never start more than a minute before it was added; a seeded one did.
UPDATE price_book SET origin = 'seed' WHERE valid_from < created_at - interval '1 minute';
