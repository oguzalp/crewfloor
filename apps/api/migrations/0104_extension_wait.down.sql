UPDATE runs SET reason = NULL WHERE reason = 'extension';
ALTER TABLE runs DROP CONSTRAINT runs_reason_check;
ALTER TABLE runs ADD CONSTRAINT runs_reason_check CHECK (reason IN ('budget', 'runner_offline', 'slots_full', 'confirm', 'agent_busy', 'provider_limit', 'folder_busy'));
ALTER TABLE runs DROP COLUMN waiting_for;
