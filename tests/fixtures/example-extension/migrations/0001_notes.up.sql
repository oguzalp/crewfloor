CREATE TABLE notes(
  project_id uuid PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  text text NOT NULL
);
