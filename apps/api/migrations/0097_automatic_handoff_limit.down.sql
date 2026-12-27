UPDATE workflows SET max_depth = 8 WHERE max_depth IS NULL;
ALTER TABLE workflows ALTER COLUMN max_depth SET DEFAULT 8, ALTER COLUMN max_depth SET NOT NULL;
