-- #100: a provider plan limit (Claude's 5-hour window) holds work instead of failing it.
-- One row per sign-in or connection: the latest usage the provider reported, and, once a run was
-- refused, until when new runs on it wait and stopped workflow steps resume.
CREATE TABLE provider_limits (
  key text PRIMARY KEY,
  provider text NOT NULL,
  label text NOT NULL,
  status text,
  limit_window text,
  utilization numeric(6, 2),
  resets_at timestamptz,
  limited_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE runs DROP CONSTRAINT runs_reason_check;
ALTER TABLE runs ADD CONSTRAINT runs_reason_check CHECK (reason IN ('budget', 'runner_offline', 'slots_full', 'confirm', 'agent_busy', 'provider_limit'));
-- On a run the provider refused: when its limit resets, so a stopped workflow step knows when to resume.
ALTER TABLE runs ADD COLUMN limited_until timestamptz;
