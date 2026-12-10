CREATE TABLE presets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text NOT NULL,data jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
INSERT INTO presets(id, name, data, created_at)
SELECT a.source_preset_id, a.name,
  jsonb_build_object('provider', a.runtime, 'model', a.model, 'instructions', a.instructions,
    'skillIds', coalesce((SELECT jsonb_agg(s.skill_id) FROM agent_skills s WHERE s.agent_id = a.id), '[]'::jsonb)),
  a.created_at
FROM agents a WHERE a.source_preset_id IS NOT NULL;
