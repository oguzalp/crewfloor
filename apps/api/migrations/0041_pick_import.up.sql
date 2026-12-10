-- `pick` imports and syncs only the items listed in task_source_items (#222).
ALTER TABLE task_sources
  ADD COLUMN import_mode text NOT NULL DEFAULT 'filter' CHECK (import_mode IN ('filter', 'pick'));

CREATE TABLE task_source_items (
  source_id uuid NOT NULL REFERENCES task_sources(id) ON DELETE CASCADE,
  external_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source_id, external_id)
);
