-- #272: whose Claude Code and Codex sign-ins a runner has, and who started each piece of work. A person who is
-- removed leaves NULL: their sign-ins are off and their automatic work has nobody to pay for it.
ALTER TABLE runners ADD COLUMN sign_in_owner_id uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE runs ADD COLUMN started_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE workflow_instances ADD COLUMN started_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE batches ADD COLUMN started_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE queued_messages ADD COLUMN sent_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE projects ADD COLUMN created_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE schedules ADD COLUMN switched_on_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE workflows ADD COLUMN switched_on_by uuid REFERENCES users(id) ON DELETE SET NULL;
