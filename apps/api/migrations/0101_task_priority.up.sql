-- #227: ready tasks start by priority. `none` = No priority, which every existing task has.
ALTER TABLE tasks ADD COLUMN priority text NOT NULL DEFAULT 'none'
  CHECK (priority IN ('urgent','high','medium','low','none'));
