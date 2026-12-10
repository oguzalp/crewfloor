-- #174: revert state of merge runs, filled by the host runner from GitHub. NULL revert_checked_at = never checked.
ALTER TABLE runs ADD COLUMN reverted_by text, ADD COLUMN revert_checked_at timestamptz;
