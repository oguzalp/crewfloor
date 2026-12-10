UPDATE runs SET reason = NULL WHERE reason IN ('runner_offline', 'slots_full');
ALTER TABLE runs DROP CONSTRAINT runs_reason_check;
ALTER TABLE runs ADD CONSTRAINT runs_reason_check CHECK (reason IN ('budget'));
