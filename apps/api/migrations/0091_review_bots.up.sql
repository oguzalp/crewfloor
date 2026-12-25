-- #178: bots whose review comments may send a pull request back from the merge step; empty = none.
ALTER TABLE projects ADD COLUMN review_bots text[] NOT NULL DEFAULT '{}';
