-- #65: a rolling batch stays open and appends tasks that match its filter after it started.
ALTER TABLE batches ADD COLUMN rolling boolean NOT NULL DEFAULT false;
