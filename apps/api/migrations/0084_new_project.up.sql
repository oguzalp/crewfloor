-- #158: a project may start from nothing: the runner makes its folder. `folder_status` is `ready`
-- for every folder somebody else made; runs are refused until it is. `run_in_place` = no worktree
-- per run: the project's runs work in its own folder, one writer at a time.
ALTER TABLE projects
  ADD COLUMN folder_status text NOT NULL DEFAULT 'ready'
    CONSTRAINT projects_folder_status_check CHECK (folder_status IN ('ready','creating','failed')),
  ADD COLUMN folder_error text,
  ADD COLUMN folder_checked_at timestamptz,
  ADD COLUMN run_in_place boolean NOT NULL DEFAULT false;
-- A run waiting for another one to leave the folder they share.
ALTER TABLE runs DROP CONSTRAINT runs_reason_check;
ALTER TABLE runs ADD CONSTRAINT runs_reason_check CHECK (reason IN ('budget', 'runner_offline', 'slots_full', 'confirm', 'agent_busy', 'provider_limit', 'folder_busy'));
