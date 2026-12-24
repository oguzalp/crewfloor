-- #7: a project may be a clone the runner makes from a repository address. `clone_url` holds that
-- address without any secret; null for every other project. `clone_branch` null = the default branch.
ALTER TABLE projects
  ADD COLUMN clone_url text,
  ADD COLUMN clone_branch text;
