-- #215: no value = the limit is worked out from the steps and the loop limit. Saved limits stay.
ALTER TABLE workflows ALTER COLUMN max_depth DROP NOT NULL, ALTER COLUMN max_depth DROP DEFAULT;
