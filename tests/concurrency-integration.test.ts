import { beforeAll, afterAll, beforeEach, describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
// Opt-in like integration.test.ts: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('Concurrency limits on PostgreSQL (#46)', () => {
  let sql: any, service: any, agents: any, projectId: string;
  const permissions = {
    read: 'allow',
    write: 'allow',
    bash: 'ask',
    push: 'deny',
    merge: 'deny',
    external: 'ask',
  };
  const agent = async (cap = 1) =>
    (
      await sql`INSERT INTO agents(name,runtime,permissions,max_concurrent_runs) VALUES(${'C ' + randomUUID().slice(0, 8)},'claude',${sql.json(permissions)},${cap}) RETURNING id`
    )[0].id as string;
  // Before 2030: usage-integration deletes runs it finds in its 2030+ report windows.
  let created = Date.parse('2028-01-01T00:00:00Z');
  const run = async (agentId: string | null, status = 'queued') => {
    const id = randomUUID();
    created += 1000;
    await sql`INSERT INTO runs(id,project_id,provider,prompt,status,input,agent_id,created_at)
      VALUES(${id},${projectId},'claude','concurrency fixture',${status},${sql.json({ projectId })},${agentId},${new Date(created).toISOString()})`;
    return id;
  };
  const rows = async (...ids: string[]) =>
    Promise.all(
      ids.map(async (id) => (await sql`SELECT status, reason FROM runs WHERE id=${id}`)[0]),
    );
  const setMaxRuns = (maxRuns: number) =>
    sql`INSERT INTO settings(key,value) VALUES('concurrency',${sql.json({ maxRuns })}) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`;

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    service = await import('../apps/api/src/service');
    agents = await import('../apps/api/src/agents');
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'concurrency',${'/test/' + projectId})`;
  });
  beforeEach(async () => {
    await sql`UPDATE runs SET status='completed' WHERE status IN ('queued','dispatching','running','waiting_approval')`;
    await sql`INSERT INTO settings(key,value) VALUES('runner',${sql.json({ lastSeen: new Date().toISOString() })}) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`;
    await sql`DELETE FROM settings WHERE key='concurrency'`;
  });
  afterAll(async () => {
    await sql`UPDATE runs SET status='completed' WHERE project_id=${projectId} AND status NOT IN ('completed','failed','cancelled','interrupted')`;
    await sql`DELETE FROM settings WHERE key='concurrency'`;
    await sql?.end();
  });

  it('defaults to two slots and one run per agent', async () => {
    const [a, b, c] = [await agent(), await agent(), await agent()];
    const ids = [await run(a), await run(a), await run(b), await run(c)];
    await service.dispatch();
    expect(await rows(...ids)).toEqual([
      { status: 'dispatching', reason: null },
      { status: 'queued', reason: 'agent_busy' },
      { status: 'dispatching', reason: null },
      { status: 'queued', reason: 'slots_full' },
    ]);
  });

  it('runs maxRuns at once and starts runs queued behind a busy agent', async () => {
    await setMaxRuns(3);
    const [busy, b, c] = [await agent(), await agent(), await agent()];
    await run(busy, 'running');
    const ids = [await run(busy), await run(b), await run(c), await run(null)];
    await service.dispatch();
    expect(await rows(...ids)).toEqual([
      { status: 'queued', reason: 'agent_busy' },
      { status: 'dispatching', reason: null },
      { status: 'dispatching', reason: null },
      { status: 'queued', reason: 'slots_full' },
    ]);
  });

  it('honours a per-agent cap above one and clears agent_busy once the agent frees up', async () => {
    await setMaxRuns(16);
    const a = await agent(2);
    const ids = [await run(a), await run(a), await run(a)];
    await service.dispatch();
    expect((await rows(...ids)).map((r) => r.status)).toEqual([
      'dispatching',
      'dispatching',
      'queued',
    ]);
    expect((await rows(ids[2]))[0].reason).toBe('agent_busy');
    await sql`UPDATE runs SET status='completed' WHERE id=${ids[0]}`;
    await service.dispatch();
    expect(await rows(ids[2])).toEqual([{ status: 'dispatching', reason: null }]);
  });

  it('never exceeds an agent cap or maxRuns with parallel dispatch calls', async () => {
    await setMaxRuns(3);
    const [a, b] = [await agent(1), await agent(2)];
    for (let i = 0; i < 3; i++) await run(a);
    for (let i = 0; i < 3; i++) await run(b);
    await Promise.all([service.dispatch(), service.dispatch(), service.dispatch()]);
    const active = await sql`SELECT agent_id, count(*)::int n FROM runs
      WHERE project_id=${projectId} AND status='dispatching' GROUP BY agent_id`;
    const count = (id: string) => active.find((x: any) => x.agent_id === id)?.n ?? 0;
    expect(count(a)).toBe(1);
    expect(count(b)).toBe(2);
  });

  it('fails closed on a damaged concurrency setting', async () => {
    await sql`INSERT INTO settings(key,value) VALUES('concurrency',${sql.json({ maxRuns: 0 })})`;
    const id = await run(await agent());
    await expect(service.dispatch()).rejects.toThrow();
    expect(await rows(id)).toEqual([{ status: 'queued', reason: null }]);
  });

  it('stores max_concurrent_runs through the agent API and rejects out-of-range caps', async () => {
    const created = await agents.createAgent({
      name: 'Par ' + randomUUID().slice(0, 4),
      runtime: 'claude',
    });
    expect(created.maxConcurrentRuns).toBe(1);
    expect((await agents.updateAgent(created.id, { maxConcurrentRuns: 3 })).maxConcurrentRuns).toBe(
      3,
    );
    await expect(agents.updateAgent(created.id, { maxConcurrentRuns: 9 })).rejects.toThrow();
  });
  it('hands the project setup command to the runner with the launch (#28)', async () => {
    await sql`UPDATE projects SET setup_command='pnpm install' WHERE id=${projectId}`;
    try {
      const id = await run(null);
      await service.dispatch();
      const [command] =
        await sql`SELECT payload FROM commands WHERE run_id=${id} AND type='launch'`;
      expect(command.payload.setupCommand).toBe('pnpm install');
    } finally {
      await sql`UPDATE projects SET setup_command=NULL WHERE id=${projectId}`;
    }
  });

  it("#77: hands the project's GitLab or Bitbucket sign-in to the runner, never a pasted token", async () => {
    const [signIn] =
      await sql`INSERT INTO connections(name,kind,credential_source,sealed_secret,key_id,oauth_grant,base_url)
      VALUES(${'GL ' + randomUUID()},'gitlab_token','oauth','x','0123456789abcdef',${randomUUID()},'https://git.acme.io')
      RETURNING id, name`;
    const [pasted] = await sql`INSERT INTO connections(name,kind,credential_ref)
      VALUES(${'GL ' + randomUUID()},'gitlab_token','ACME_GL') RETURNING id`;
    const payloadOf = async (connectionId: string) => {
      await sql`UPDATE projects SET code_host_connection_id=${connectionId} WHERE id=${projectId}`;
      const id = await run(null);
      await service.dispatch();
      const [command] =
        await sql`SELECT payload FROM commands WHERE run_id=${id} AND type='launch'`;
      return command.payload;
    };
    try {
      const payload = await payloadOf(signIn.id);
      expect(payload.codeHost).toEqual({
        name: signIn.name,
        kind: 'gitlab_token',
        credentialRef: null,
        credentialSource: 'oauth',
        sealed: Buffer.from('x').toString('base64'),
        keyId: '0123456789abcdef',
        baseUrl: 'https://git.acme.io',
      });
      expect(payload.githubApp).toBeUndefined();
      expect((await payloadOf(pasted.id)).codeHost).toBeUndefined();
    } finally {
      await sql`UPDATE projects SET code_host_connection_id=NULL WHERE id=${projectId}`;
      await sql`DELETE FROM connections WHERE id IN (${signIn.id}, ${pasted.id})`;
    }
  });

  it("#8b: hands the project's GitHub App connection to the runner, never a token connection", async () => {
    const [app] = await sql`INSERT INTO connections(name,kind,credential_ref,app_id)
      VALUES(${'App ' + randomUUID()},'github_app','ACME_APP_KEY','77') RETURNING id, name`;
    const [pat] = await sql`INSERT INTO connections(name,kind,credential_ref)
      VALUES(${'PAT ' + randomUUID()},'github_token','ACME_PAT') RETURNING id`;
    const payloadOf = async () => {
      const id = await run(null);
      await service.dispatch();
      const [command] =
        await sql`SELECT payload FROM commands WHERE run_id=${id} AND type='launch'`;
      // Frees its slot, and the folder, for the next one.
      await sql`UPDATE runs SET status='completed' WHERE id=${id}`;
      return command.payload;
    };
    try {
      await sql`UPDATE projects SET code_host_connection_id=${app.id} WHERE id=${projectId}`;
      expect((await payloadOf()).githubApp).toEqual({
        name: app.name,
        kind: 'github_app',
        credentialRef: 'ACME_APP_KEY',
        sealed: null,
        keyId: null,
        appId: '77',
      });
      await sql`UPDATE projects SET code_host_connection_id=${pat.id} WHERE id=${projectId}`;
      const plain = await payloadOf();
      expect(plain.githubApp).toBeUndefined();
      expect(plain.fetchBase).toBeUndefined();
      // #7: the fetch may use any code host connection; a run in the folder has nothing to fetch for.
      await sql`UPDATE projects SET fetch_base=true WHERE id=${projectId}`;
      const fetched = await payloadOf();
      expect(fetched.fetchBase.connection).toMatchObject({
        kind: 'github_token',
        credentialRef: 'ACME_PAT',
      });
      expect(fetched.codeHost).toBeUndefined();
      await sql`UPDATE projects SET code_host_connection_id=NULL WHERE id=${projectId}`;
      expect((await payloadOf()).fetchBase).toEqual({ connection: null });
      await sql`UPDATE projects SET run_in_place=true WHERE id=${projectId}`;
      expect((await payloadOf()).fetchBase).toBeUndefined();
    } finally {
      await sql`UPDATE projects SET fetch_base=false, run_in_place=false WHERE id=${projectId}`;
      await sql`UPDATE projects SET code_host_connection_id=NULL WHERE id=${projectId}`;
      await sql`DELETE FROM connections WHERE id IN (${app.id}, ${pat.id})`;
    }
  });
});
