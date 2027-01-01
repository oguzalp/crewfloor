-- #285: the browser an agent's runs work with (`agentBrowserSchema`). Agents start without one.
ALTER TABLE agents ADD COLUMN browser jsonb NOT NULL
  DEFAULT '{"mode":"off","withoutAsking":true,"proof":false}';
