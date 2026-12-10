-- An archived project leaves the pickers and takes no new runs; its history stays.
ALTER TABLE projects ADD COLUMN archived_at timestamptz;
