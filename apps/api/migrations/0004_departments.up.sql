-- Default departments so the org chart and agent templates have columns on a fresh install.
INSERT INTO departments(name, sort) VALUES ('Engineering',10),('QA',20),('Code Review',30),('Marketing',40),('Sales',50),('Support',60) ON CONFLICT (name) DO NOTHING;
