-- #119: agents replace presets. Legacy schedules keep `presetId`, resolved through agents.source_preset_id.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM presets p WHERE NOT EXISTS (SELECT 1 FROM agents a WHERE a.source_preset_id = p.id)) THEN
    RAISE EXCEPTION 'Every preset must have an agent before presets is dropped';
  END IF;
END $$;
DROP TABLE presets;
