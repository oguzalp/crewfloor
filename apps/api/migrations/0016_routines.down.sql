UPDATE runs SET status = 'cancelled', reason = NULL WHERE reason = 'confirm';
ALTER TABLE runs DROP CONSTRAINT runs_reason_check;
ALTER TABLE runs ADD CONSTRAINT runs_reason_check CHECK (reason IN ('budget', 'runner_offline', 'slots_full'));
ALTER TABLE schedules DROP COLUMN confirm;
ALTER TABLE schedules DROP COLUMN agent_id;
