ALTER TABLE agents
  ADD COLUMN budget_monthly_usd numeric(12,4) CHECK (budget_monthly_usd >= 0),
  ADD COLUMN budget_warn_pct integer NOT NULL DEFAULT 80 CHECK (budget_warn_pct BETWEEN 1 AND 100);
UPDATE agents a SET budget_monthly_usd = b.limit_usd, budget_warn_pct = b.warn_pct
  FROM budgets b WHERE b.scope = 'agent' AND b.period = 'month' AND b.scope_id = a.id;
DROP TABLE budget_reservations;
DROP TABLE budgets;
ALTER TABLE runs DROP COLUMN reason;
