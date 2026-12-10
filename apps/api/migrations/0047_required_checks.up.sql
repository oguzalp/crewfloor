-- #248: check names the merge gate requires on the pull request head; empty = no requirement.
ALTER TABLE projects ADD COLUMN required_checks text[] NOT NULL DEFAULT '{}';
