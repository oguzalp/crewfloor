-- #106: a step's reported status ('success' | 'failed' | 'blocked') and its report (summary,
-- warnings, assumptions, questions, artifacts, source). `verdict` stays filled for metrics.
ALTER TABLE runs ADD COLUMN outcome text, ADD COLUMN report jsonb;
-- #106: the labels that keep a task out of batches became a setting. An install that already has
-- tasks or batches keeps the old built-in pair; a fresh install starts without any.
INSERT INTO settings(key, value)
SELECT 'batchHoldLabels', '["manual","gate"]'::jsonb
WHERE EXISTS (SELECT 1 FROM tasks) OR EXISTS (SELECT 1 FROM batches)
ON CONFLICT (key) DO NOTHING;
