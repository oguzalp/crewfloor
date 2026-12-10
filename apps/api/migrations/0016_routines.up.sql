-- #50: a routine is a schedule owned by an agent, optionally confirmed in the approval inbox.
ALTER TABLE schedules ADD COLUMN agent_id uuid REFERENCES agents(id);
ALTER TABLE schedules ADD COLUMN confirm boolean NOT NULL DEFAULT false;
UPDATE schedules SET agent_id = (data->'launch'->>'agentId')::uuid
WHERE data->'launch'->>'agentId' IS NOT NULL AND EXISTS (SELECT 1 FROM agents WHERE id = (data->'launch'->>'agentId')::uuid);
-- A confirmed routine's run waits queued for its "Run <name> now?" approval.
ALTER TABLE runs DROP CONSTRAINT runs_reason_check;
ALTER TABLE runs ADD CONSTRAINT runs_reason_check CHECK (reason IN ('budget', 'runner_offline', 'slots_full', 'confirm'));
