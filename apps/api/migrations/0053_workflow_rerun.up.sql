-- A task can run the same workflow again once its earlier instance ended. Open instances stay
-- one per task (workflow_instances_one_open); triggers still start a workflow once per task.
ALTER TABLE workflow_instances DROP CONSTRAINT workflow_instances_workflow_id_task_id_key;
CREATE INDEX workflow_instances_workflow_task ON workflow_instances(workflow_id, task_id);
