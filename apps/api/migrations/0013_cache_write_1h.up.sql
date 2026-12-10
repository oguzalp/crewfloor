-- 1-hour prompt-cache writes cost more than 5-minute ones (#76). Existing rows get the provider's
-- ratio (2x base input vs 1.25x base input = 1.6x the 5-minute rate).
ALTER TABLE price_book ADD COLUMN cache_write_1h_usd_per_mtok numeric(12,6);
UPDATE price_book SET cache_write_1h_usd_per_mtok = cache_write_usd_per_mtok * 1.6;
ALTER TABLE price_book
  ALTER COLUMN cache_write_1h_usd_per_mtok SET NOT NULL,
  ADD CHECK (cache_write_1h_usd_per_mtok >= 0);
-- Part of cache_write_tokens written with a 1-hour lifetime; NULL when the provider does not say.
ALTER TABLE run_usage ADD COLUMN cache_write_1h_tokens bigint;
