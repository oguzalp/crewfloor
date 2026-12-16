-- #109: an unattended step that has this many actions refused stops as `blocked` instead of
-- spending its budget against permissions it does not have.
ALTER TABLE workflows ADD COLUMN max_denials integer NOT NULL DEFAULT 5
  CHECK (max_denials BETWEEN 1 AND 50);
