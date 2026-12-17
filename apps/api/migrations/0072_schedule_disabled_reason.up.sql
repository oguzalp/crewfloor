-- #15: why Crewfloor turned a schedule off (failed launch, archived project); null when a person paused it.
ALTER TABLE schedules ADD COLUMN disabled_reason text;
