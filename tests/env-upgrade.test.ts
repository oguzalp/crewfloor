import { describe, expect, it } from 'vitest';
import { upgradeEnv } from '../scripts/env-upgrade.mjs';

describe('env upgrade after the Crewfloor rename', () => {
  it('pins the legacy database and volume for an Agent Manager .env', () => {
    const { text, changed } = upgradeEnv(
      'DATABASE_URL=postgres://agent:agent@127.0.0.1:54329/agent_manager\nAPP_TOKEN=x\n',
    );
    expect(changed).toBe(true);
    expect(text).toContain('DB_NAME=agent_manager');
    expect(text).toContain('DB_VOLUME=agent-manager_postgres-data');
    expect(text.startsWith('DATABASE_URL=')).toBe(true);
  });

  it('leaves a new Crewfloor .env alone', () => {
    const env = 'DATABASE_URL=postgres://agent:agent@127.0.0.1:54329/crewfloor\n';
    expect(upgradeEnv(env)).toEqual({ text: env, changed: false });
  });

  it('is idempotent once DB_NAME is set', () => {
    const once = upgradeEnv('DATABASE_URL=postgres://a:b@h:1/agent_manager\n').text;
    expect(upgradeEnv(once)).toEqual({ text: once, changed: false });
  });
});
