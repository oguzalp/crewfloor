-- A pinned skill revision per agent; NULL = latest. MATCH SIMPLE skips the FK check for NULL.
ALTER TABLE agent_skills ADD COLUMN revision integer,
  ADD CONSTRAINT agent_skills_revision_fkey FOREIGN KEY (skill_id, revision)
    REFERENCES skill_revisions(skill_id, revision);
