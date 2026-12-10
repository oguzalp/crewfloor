-- #122: the thinking level the provider actually got, from the run's root session event.
-- 'none' = the session reported no level sent (unsupported or default); NULL = not reported yet.
ALTER TABLE runs ADD COLUMN applied_effort text;
