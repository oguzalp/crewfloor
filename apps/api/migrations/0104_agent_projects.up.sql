-- #265: an agent works in every project unless it names some; empty = every project.
ALTER TABLE agents ADD COLUMN project_ids uuid[] NOT NULL DEFAULT '{}';
