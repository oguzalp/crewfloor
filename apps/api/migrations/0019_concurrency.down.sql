UPDATE runs SET reason = NULL WHERE reason = 'agent_busy';
ALTER TABLE runs DROP CONSTRAINT runs_reason_check;
ALTER TABLE runs ADD CONSTRAINT runs_reason_check CHECK (reason IN ('budget', 'runner_offline', 'slots_full', 'confirm'));
ALTER TABLE agents DROP COLUMN max_concurrent_runs;
DELETE FROM settings WHERE key = 'concurrency';
