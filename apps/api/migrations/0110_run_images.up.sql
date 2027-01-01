-- #284: pictures a run's tools returned (screenshots). They go with the run's events.
CREATE TABLE run_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  tool_call_id text NOT NULL,
  name text,
  page text,
  mime text NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/gif', 'image/webp')),
  size integer NOT NULL CHECK (size > 0),
  sha256 text NOT NULL,
  content bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- The runner may send a picture again after a lost answer.
CREATE UNIQUE INDEX run_images_once ON run_images (run_id, tool_call_id, sha256);
CREATE INDEX run_images_created ON run_images (created_at);
-- When the retention time removed the run's pictures, so the run can say so.
ALTER TABLE runs ADD COLUMN images_removed_at timestamptz;
