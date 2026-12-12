-- #53: names the sync that holds a tracker source's lease, so a late page from an expired one
-- cannot move the cursor, finish the sync or release the newer holder's lease.
ALTER TABLE task_sources ADD COLUMN sync_lease_id uuid;
