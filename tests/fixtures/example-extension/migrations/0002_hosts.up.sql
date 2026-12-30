CREATE TABLE hosts (
  runner_id uuid PRIMARY KEY REFERENCES runners(id) ON DELETE CASCADE,
  hostname text NOT NULL
);
