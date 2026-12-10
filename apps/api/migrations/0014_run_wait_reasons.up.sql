-- #79: dispatch() records why a queued run waits.
ALTER TABLE runs DROP CONSTRAINT runs_reason_check;
ALTER TABLE runs ADD CONSTRAINT runs_reason_check CHECK (reason IN ('budget', 'runner_offline', 'slots_full'));
