-- #224: a message written while a run works. It is sent when the run completes and otherwise stays
-- for the person. `id` becomes the follow-up run's id, so sending it twice finds the first run.
CREATE TABLE queued_messages (
  run_id uuid PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  prompt text NOT NULL,
  model text,
  effort text,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
