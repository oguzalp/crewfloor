UPDATE runs SET reason = NULL WHERE reason = 'folder_busy';
ALTER TABLE runs DROP CONSTRAINT runs_reason_check;
ALTER TABLE runs ADD CONSTRAINT runs_reason_check CHECK (reason IN ('budget', 'runner_offline', 'slots_full', 'confirm', 'agent_busy', 'provider_limit'));
ALTER TABLE projects
  DROP COLUMN run_in_place, DROP COLUMN folder_checked_at, DROP COLUMN folder_error,
  DROP COLUMN folder_status;
