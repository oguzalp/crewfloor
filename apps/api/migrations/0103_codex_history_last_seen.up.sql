-- #242: Codex history used to be stamped "seen now" on every refresh. New refreshes use the
-- thread's own time, but rows that are no longer refreshed (monitoring off) kept the old stamp.
UPDATE sessions SET last_seen = to_timestamp((data->>'updatedAt')::double precision)
WHERE managed = false AND provider = 'codex' AND evidence = 'history'
  AND data->>'updatedAt' ~ '^[1-9][0-9]{8,9}(\.[0-9]+)?$'
  AND last_seen > to_timestamp((data->>'updatedAt')::double precision);
