-- #17: a queued run that an extension holds, and the reason it gave.
ALTER TABLE runs ADD COLUMN waiting_for text;
ALTER TABLE runs DROP CONSTRAINT runs_reason_check;
ALTER TABLE runs ADD CONSTRAINT runs_reason_check CHECK (reason IN ('budget', 'runner_offline', 'slots_full', 'confirm', 'agent_busy', 'provider_limit', 'folder_busy', 'extension'));
