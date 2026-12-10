// Keeps an Agent Manager install on its existing database after the Crewfloor rename.
// Compose now defaults to the database `crewfloor` in the volume `crewfloor_postgres-data`;
// an older .env that still points at `agent_manager` gets explicit names instead of an empty database.
export function upgradeEnv(text) {
  const legacy = /^DATABASE_URL=.*\/agent_manager\s*$/m.test(text);
  if (!legacy || /^DB_NAME=/m.test(text)) return { text, changed: false };
  const add = [
    '',
    '# Added by Crewfloor setup: keep using the Agent Manager database and Docker volume.',
    'DB_NAME=agent_manager',
    'DB_VOLUME=agent-manager_postgres-data',
    '',
  ].join('\n');
  return { text: text.replace(/\n*$/, '\n') + add, changed: true };
}
