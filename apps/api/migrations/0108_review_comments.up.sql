-- #276: Crewfloor posts review results on the pull request. Existing projects stay as they were: their agents may
-- already comment themselves.
ALTER TABLE projects ADD COLUMN review_comments boolean NOT NULL DEFAULT false;
ALTER TABLE projects ALTER COLUMN review_comments SET DEFAULT true;
