-- #219: the status a tracker state without a mapping was counted as; a trigger does not start on it.
ALTER TABLE tasks ADD COLUMN inferred_status text;
