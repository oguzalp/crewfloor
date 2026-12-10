CREATE TABLE departments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text NOT NULL UNIQUE,sort integer NOT NULL DEFAULT 0,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE connections(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text NOT NULL UNIQUE,kind text NOT NULL CHECK (kind IN ('anthropic_key','openrouter_key','claude_local_login','codex_local_login')),credential_ref text,base_url text,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE agents(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  role text NOT NULL DEFAULT 'Agent',
  department_id uuid REFERENCES departments(id),
  reports_to uuid REFERENCES agents(id),
  runtime text NOT NULL CHECK (runtime IN ('claude','codex','openrouter')),
  connection_id uuid REFERENCES connections(id),
  model text NOT NULL DEFAULT '',
  effort text,
  instructions text NOT NULL DEFAULT '',
  -- Exactly the six permission categories; zod validates the values.
  permissions jsonb NOT NULL CHECK (jsonb_typeof(permissions)='object' AND permissions ?& ARRAY['read','write','bash','push','merge','external'] AND permissions - ARRAY['read','write','bash','push','merge','external'] = '{}'::jsonb),
  budget_monthly_usd numeric(12,4) CHECK (budget_monthly_usd >= 0),
  run_cap_usd numeric(12,4) CHECK (run_cap_usd >= 0),
  budget_warn_pct integer NOT NULL DEFAULT 80 CHECK (budget_warn_pct BETWEEN 1 AND 100),
  voice text,
  avatar_color text NOT NULL DEFAULT 'teal',
  -- No foreign key: presets is dropped in F1 and this stays as provenance.
  source_preset_id uuid UNIQUE,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE agent_subagents(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),agent_id uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,slug text NOT NULL,description text NOT NULL,instructions text NOT NULL,model text,tools text[],sort integer NOT NULL DEFAULT 0,UNIQUE(agent_id,slug));
CREATE TABLE agent_skills(agent_id uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,skill_id uuid NOT NULL REFERENCES skills(id),PRIMARY KEY(agent_id,skill_id));
CREATE TABLE agent_mcp_grants(agent_id uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,server text NOT NULL,tools text[],PRIMARY KEY(agent_id,server));
ALTER TABLE runs ADD COLUMN agent_id uuid REFERENCES agents(id);
INSERT INTO agents(name,runtime,model,instructions,permissions,source_preset_id,created_at,updated_at)
SELECT p.name, p.data->>'provider', coalesce(p.data->>'model',''), coalesce(p.data->>'instructions',''),
  '{"read":"allow","write":"allow","bash":"ask","push":"deny","merge":"deny","external":"ask"}'::jsonb,
  p.id, p.created_at, p.created_at
FROM presets p
ON CONFLICT (source_preset_id) DO NOTHING;
-- Skill ids that no longer exist are skipped by the join.
INSERT INTO agent_skills(agent_id,skill_id)
SELECT a.id, sk.id
FROM agents a
JOIN presets p ON p.id = a.source_preset_id
CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(p.data->'skillIds')='array' THEN p.data->'skillIds' ELSE '[]'::jsonb END) AS x(skill_id)
JOIN skills sk ON sk.id::text = x.skill_id
ON CONFLICT DO NOTHING;
