-- An unattended workflow (an autonomous loop) never waits on a person mid-step: questions and
-- `ask` permissions are refused with an instruction to decide and continue. Off by default.
ALTER TABLE workflows ADD COLUMN unattended boolean NOT NULL DEFAULT false;
