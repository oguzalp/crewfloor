-- #10: test results an agent reported with the platform `report_tests` tool, one row per suite.
CREATE TABLE run_tests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  suite text NOT NULL,
  passed integer NOT NULL CHECK (passed >= 0),
  failed integer NOT NULL CHECK (failed >= 0),
  skipped integer NOT NULL DEFAULT 0 CHECK (skipped >= 0),
  coverage numeric(5,2) CHECK (coverage BETWEEN 0 AND 100),
  failures jsonb NOT NULL DEFAULT '[]',
  command text,
  duration_ms integer,
  reported_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, suite)
);
