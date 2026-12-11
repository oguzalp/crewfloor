-- #28: a command the runner runs in each new worktree before the agent starts (for example an install and build).
ALTER TABLE projects ADD COLUMN setup_command text;
