-- #53: tasks trace back to the goal they serve; deleting a goal unlinks its tasks, never deletes them.
CREATE TABLE goals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  target_date date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'done', 'dropped')),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE tasks ADD COLUMN goal_id uuid REFERENCES goals(id) ON DELETE SET NULL;
CREATE INDEX tasks_goal_id ON tasks(goal_id) WHERE goal_id IS NOT NULL;
