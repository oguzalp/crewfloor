import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { defaultPermissions } from '../packages/shared/src';
import { mcpTestsEnabled, startApiProcess } from './fixtures/mcp-api';
import { signIn, testAccount } from '../scripts/sign-in.mjs';

const refusal = "Hosted Crewfloor needs an API-key connection; pick one in the agent's settings";

/** A hosted control plane (#69): no RUNNER_TOKEN, API-key runs only, no host backup, proxy-aware limits. */
describe.skipIf(!mcpTestsEnabled)('hosted control plane', () => {
  let api: Awaited<ReturnType<typeof startApiProcess>>;
  let sql: any;
  let session: Record<string, string>;
  const projectId = randomUUID();
  const agents = { key: '', local: '' };

  const post = (path: string, body: object, headers: object = {}) =>
    fetch(`${api.base}/api/v1${path}`, {
      method: 'POST',
      headers: { ...session, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  const launch = async (body: object) => {
    const id = randomUUID();
    const res = await post(
      '/runs',
      { projectId, prompt: 'hosted', ...body },
      { 'idempotency-key': id },
    );
    const rows = await sql`SELECT 1 FROM runs WHERE id=${id}`;
    return { res, created: rows.length === 1 };
  };
  const agent = async (kind: string, ref: string | null) => {
    const [c] =
      await sql`INSERT INTO connections(name,kind,credential_ref) VALUES(${`Hosted ${randomUUID()}`},${kind},${ref}) RETURNING id`;
    const [a] =
      await sql`INSERT INTO agents(name,runtime,permissions,connection_id) VALUES(${`Hosted ${randomUUID()}`},'claude',${sql.json(defaultPermissions)},${c.id}) RETURNING id`;
    return a.id as string;
  };

  beforeAll(async () => {
    // RUNNER_TOKEN unset: the control plane must start without a co-located runner credential.
    api = await startApiProcess({ CREWFLOOR_HOSTED: 'true', RUNNER_TOKEN: '' });
    sql = api.sql;
    session = await signIn(api.base, { appToken: api.appToken });
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'hosted',${'/test/' + projectId})`;
    agents.key = await agent('anthropic_key', 'CREWFLOOR_TEST_KEY');
    agents.local = await agent('claude_local_login', null);
  });
  afterAll(async () => {
    await sql`UPDATE runs SET status='completed' WHERE project_id=${projectId}`;
    await api.stop();
  });

  it('sets up the first runner, which has no RUNNER_TOKEN here (#269)', async () => {
    const [env] = await sql`SELECT id FROM runners WHERE token_hash IS NULL`;
    try {
      const made = await post(`/runners/${env.id}/setup-code`, {});
      expect(made.status).toBe(201);
      const { code } = await made.json();
      const { token } = await (await post('/runner/setup', { code })).json();
      const commands = await fetch(`${api.base}/api/v1/runner/commands`, {
        headers: { authorization: `Bearer ${token}` },
      });
      expect(commands.status).toBe(200);
    } finally {
      // The other files expect the runner of RUNNER_TOKEN.
      await sql`UPDATE runners SET token_hash=NULL, prefix=NULL WHERE id=${env.id}`;
    }
  });

  it('refuses a local sign-in that nobody switched on, and creates no run (#272)', async () => {
    const { res, created } = await launch({ agentId: agents.local });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/Claude Code sign-in .* is not switched on/);
    expect(created).toBe(false);
  });

  it('refuses an agentless launch and creates no run', async () => {
    const { res, created } = await launch({ provider: 'claude' });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(refusal);
    expect(created).toBe(false);
  });

  it('accepts a launch on an API-key connection', async () => {
    const { res, created } = await launch({ agentId: agents.key });
    expect(res.status).toBe(201);
    expect(created).toBe(true);
  });

  it('gates the shared launch resolver, so schedules, workflows, plans and assignments refuse too', async () => {
    const { config } = await import('../apps/api/src/config');
    const { resolveLaunch } = await import('../apps/api/src/launch-agent');
    const input = { projectId, prompt: 'p', model: '', baseRef: 'HEAD', skillIds: [] };
    config.hosted = true;
    try {
      await expect(
        sql.begin((tx: any) => resolveLaunch(tx, { ...input, agentId: agents.local })),
      ).rejects.toThrow('is not switched on');
      await expect(
        sql.begin((tx: any) => resolveLaunch(tx, { ...input, agentId: agents.key })),
      ).resolves.toBeTruthy();
    } finally {
      config.hosted = false;
    }
  });

  it('refuses backup and restore with 409', async () => {
    for (const path of ['/settings/backup', '/settings/restore']) {
      const res = await post(path, {});
      expect(res.status).toBe(409);
      expect((await res.json()).error).toMatch(/database provider's backups/);
    }
  });

  it('limits failed logins per forwarded client IP and records the client IP on sessions', async () => {
    const login = (ip: string, body: object) =>
      post('/auth/login', body, { 'x-forwarded-for': ip });
    const wrong = () => ({
      username: `nobody-${randomUUID().slice(0, 8)}`,
      password: 'wrong pass 1',
    });
    for (let i = 0; i < 10; i++) expect((await login('203.0.113.1', wrong())).status).toBe(401);
    expect((await login('203.0.113.1', wrong())).status).toBe(429);
    expect((await login('203.0.113.2', wrong())).status).toBe(401);
    // The left-most entry is the client's claim; only the proxy's own append is trusted.
    expect((await login('198.51.100.9, 203.0.113.1', wrong())).status).toBe(429);
    const ok = await login('203.0.113.2', testAccount());
    expect(ok.status).toBe(200);
    const token = ok.headers.get('set-cookie')!.split(';')[0].split('=')[1];
    const id = createHash('sha256').update(token).digest('hex');
    expect((await sql`SELECT ip FROM auth_sessions WHERE id=${id}`)[0].ip).toBe('203.0.113.2');
  });
});
