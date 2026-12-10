-- Budgets per scope and period (#39). Workspace scope is the single row with scope_id NULL.
CREATE TABLE budgets(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('agent','department','project','workspace')),
  -- No foreign key: it points at agents, departments or projects. Agents are archived, never deleted.
  scope_id uuid,
  period text NOT NULL CHECK (period IN ('day','week','month')),
  limit_usd numeric(12,4) NOT NULL CHECK (limit_usd >= 0),
  warn_pct integer NOT NULL DEFAULT 80 CHECK (warn_pct BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((scope = 'workspace') = (scope_id IS NULL)),
  UNIQUE NULLS NOT DISTINCT (scope, scope_id, period)
);
-- One row per budget and run. amount_usd is what counts now: the cap while held, the recorded
-- cost once settled, the cap again when usage stays unknown.
CREATE TABLE budget_reservations(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  budget_id uuid NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  run_id uuid NOT NULL REFERENCES runs(id),
  period_start timestamptz NOT NULL,
  cap_usd numeric(14,6) NOT NULL,
  amount_usd numeric(14,6) NOT NULL,
  state text NOT NULL CHECK (state IN ('held','settled','unknown')),
  override boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (budget_id, run_id)
);
CREATE INDEX budget_reservations_period ON budget_reservations(budget_id, period_start);
CREATE INDEX budget_reservations_run ON budget_reservations(run_id);
-- Queued: blocked by a budget. Terminal: stopped by a budget.
ALTER TABLE runs ADD COLUMN reason text CHECK (reason IN ('budget'));
-- One source of truth: the agent's monthly budget becomes a budgets row.
INSERT INTO budgets(scope, scope_id, period, limit_usd, warn_pct)
  SELECT 'agent', id, 'month', budget_monthly_usd, budget_warn_pct FROM agents
  WHERE budget_monthly_usd IS NOT NULL;
ALTER TABLE agents DROP COLUMN budget_monthly_usd, DROP COLUMN budget_warn_pct;
