-- #222: per-source sync interval, and a marker so a sync in progress is not queued twice.
ALTER TABLE task_sources
  ADD COLUMN sync_interval_minutes integer NOT NULL DEFAULT 5
    CHECK (sync_interval_minutes BETWEEN 1 AND 1440),
  ADD COLUMN sync_started_at timestamptz;
