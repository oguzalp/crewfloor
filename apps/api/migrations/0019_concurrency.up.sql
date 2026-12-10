-- #46: per-agent run cap; dispatch() marks a run whose agent is at its cap 'agent_busy'.
ALTER TABLE agents ADD COLUMN max_concurrent_runs integer NOT NULL DEFAULT 1 CHECK (max_concurrent_runs BETWEEN 1 AND 8);
ALTER TABLE runs DROP CONSTRAINT runs_reason_check;
ALTER TABLE runs ADD CONSTRAINT runs_reason_check CHECK (reason IN ('budget', 'runner_offline', 'slots_full', 'confirm', 'agent_busy'));
