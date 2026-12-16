DELETE FROM settings WHERE key = 'batchHoldLabels';
ALTER TABLE runs DROP COLUMN report, DROP COLUMN outcome;
