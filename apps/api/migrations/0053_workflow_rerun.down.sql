-- Keeps the newest instance per workflow and task; older re-runs (and their hand-offs) go.
CREATE TEMP TABLE workflow_rerun_older ON COMMIT DROP AS
  SELECT id FROM (
    SELECT id, row_number() OVER (PARTITION BY workflow_id, task_id ORDER BY created_at DESC, id) AS n
    FROM workflow_instances
  ) x WHERE n > 1;
UPDATE batch_items SET instance_id = NULL WHERE instance_id IN (SELECT id FROM workflow_rerun_older);
DELETE FROM workflow_instances WHERE id IN (SELECT id FROM workflow_rerun_older);
DROP INDEX workflow_instances_workflow_task;
ALTER TABLE workflow_instances
  ADD CONSTRAINT workflow_instances_workflow_id_task_id_key UNIQUE (workflow_id, task_id);
