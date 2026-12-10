-- #285: an archived workflow is off for good until restored; its instances stay as history.
ALTER TABLE workflows ADD COLUMN archived_at timestamptz;
