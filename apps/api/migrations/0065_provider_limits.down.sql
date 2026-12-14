ALTER TABLE runs DROP COLUMN limited_until;
UPDATE runs SET reason = NULL WHERE reason = 'provider_limit';
ALTER TABLE runs DROP CONSTRAINT runs_reason_check;
ALTER TABLE runs ADD CONSTRAINT runs_reason_check CHECK (reason IN ('budget', 'runner_offline', 'slots_full', 'confirm', 'agent_busy'));
UPDATE workflow_instances SET reason = 'step_failed', retry_at = NULL WHERE reason = 'provider_limit';
DROP TABLE provider_limits;
