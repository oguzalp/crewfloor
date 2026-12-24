-- #7: fetch origin before a run's worktree is cut, so it starts from the remote's code. On for the
-- projects Crewfloor cloned: nobody pulls in their folder.
ALTER TABLE projects ADD COLUMN fetch_base boolean NOT NULL DEFAULT false;
UPDATE projects SET fetch_base = true WHERE clone_url IS NOT NULL;
