ALTER TABLE workflows DROP COLUMN switched_on_by;
ALTER TABLE schedules DROP COLUMN switched_on_by;
ALTER TABLE projects DROP COLUMN created_by;
ALTER TABLE queued_messages DROP COLUMN sent_by;
ALTER TABLE batches DROP COLUMN started_by;
ALTER TABLE workflow_instances DROP COLUMN started_by;
ALTER TABLE runs DROP COLUMN started_by;
ALTER TABLE runners DROP COLUMN sign_in_owner_id;
