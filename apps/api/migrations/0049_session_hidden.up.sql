-- #284: an external session the user removed; a newer hook clears it.
ALTER TABLE sessions ADD COLUMN hidden_at timestamptz;
