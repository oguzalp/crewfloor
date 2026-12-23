-- Scratch databases only: the files are deleted. Steps stop waiting for them.
UPDATE workflow_steps SET transition = jsonb_set(transition, '{review_if}', (transition->'review_if') - 'deliverables')
  WHERE transition->'review_if' ? 'deliverables';
DROP TABLE deliverables;
