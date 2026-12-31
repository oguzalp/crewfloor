import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { foreignRunError } from '../packages/shared/src';
import { mcpTestsEnabled, startApiProcess } from './fixtures/mcp-api';
import { signIn } from '../scripts/sign-in.mjs';

/** The real API process (#67): two runners over HTTP, the env runner and one `cf_run_` runner. */
describe.skipIf(!mcpTestsEnabled)('remote runners', () => {
  let api: Awaited<ReturnType<typeof startApiProcess>>;
  let sql: any;
  let service: typeof import('../apps/api/src/service');
  let session: Record<string, string>;
  let envId = '';
  let remote = { id: '', token: '' };
  const projects = { env: '', remote: '' };
  const suffix = Date.now().toString(36);

  const admin = (path: string, body?: object, method = body ? 'POST' : 'GET') =>
    fetch(`${api.base}/api/v1${path}`, {
      method,
      headers: { ...session, 'content-type': 'application/json' },
      ...(body && { body: JSON.stringify(body) }),
    });
  const runner = (token: string, endpoint: string, body?: unknown) =>
    fetch(`${api.base}/api/v1/runner/${endpoint}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  const beat = (token: string, extra: object = {}) =>
    runner(token, 'heartbeat', { protocolVersion: 1, providers: {}, activeRunIds: [], ...extra });
  const run = async (projectId: string, status = 'queued', taskId: string | null = null) => {
    const id = randomUUID();
    await sql`INSERT INTO runs(id,project_id,provider,prompt,status,input,task_id)
      VALUES(${id},${projectId},'claude','runner fixture',${status},${sql.json({ projectId })},${taskId})`;
    return id;
  };
  const command = async (runId: string | null) =>
    (
      await sql`INSERT INTO commands(run_id,type,payload) VALUES(${runId},'cancel',${sql.json({ runId })}) RETURNING id`
    )[0].id as string;
  const pendingFor = async (token: string) =>
    ((await (await runner(token, 'commands')).json()) as { id: string }[]).map((c) => c.id);
  const status = async (id: string) =>
    (await sql`SELECT status, reason FROM runs WHERE id=${id}`)[0];
  const event = (runId: string, data: object) => ({
    id: randomUUID(),
    runId,
    sourceId: `runner-test:${randomUUID()}`,
    sequence: 0,
    type: 'status',
    data,
    at: new Date().toISOString(),
  });

  beforeAll(async () => {
    api = await startApiProcess();
    sql = api.sql;
    service = await import('../apps/api/src/service');
    session = await signIn(api.base, { appToken: api.appToken });
    await sql`INSERT INTO settings(key,value) VALUES('concurrency',${sql.json({ maxRuns: 16 })})
      ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`;
    await sql`UPDATE runs SET status='completed' WHERE status IN ('queued','dispatching','running','waiting_approval')`;
  });
  afterAll(async () => {
    if (envId) {
      await sql`UPDATE runners SET is_default=false WHERE id<>${envId}`;
      await sql`UPDATE runners SET is_default=true WHERE id=${envId}`;
    }
    await sql`UPDATE runs SET status='completed' WHERE project_id IN (${projects.env || randomUUID()}, ${projects.remote || randomUUID()}) AND status NOT IN ('completed','failed','cancelled','interrupted')`;
    // Back on the env runner, so a re-run (and a later rollback to 0045's UNIQUE(path)) finds one owner.
    if (projects.remote)
      await sql`UPDATE projects SET runner_id=${envId}, path=path || '-moved' WHERE id=${projects.remote} AND runner_id<>${envId}`;
    await sql`DELETE FROM settings WHERE key='concurrency'`;
    await api.stop();
  });

  it('upgrades in place: one env runner, the default, owns every project', async () => {
    const env = await sql`SELECT id, name FROM runners WHERE token_hash IS NULL AND is_default`;
    expect(env).toHaveLength(1);
    envId = env[0].id;
    expect(
      (await sql`SELECT count(*)::int AS n FROM projects WHERE runner_id <> ${envId}`)[0].n,
    ).toBe(0);
  });

  it('mints a token once and never lists a hash; only an admin may create', async () => {
    const res = await admin('/runners', { name: `remote-${suffix}` });
    expect(res.status).toBe(201);
    const created = await res.json();
    expect(created.token).toMatch(/^cf_run_/);
    remote = { id: created.runner.id, token: created.token };
    const listed = await (await admin('/runners')).text();
    const [{ token_hash }] = await sql`SELECT token_hash FROM runners WHERE id=${remote.id}`;
    expect(listed).not.toContain(created.token);
    expect(listed).not.toContain(token_hash);
    expect(JSON.parse(listed).find((r: any) => r.id === envId)).toMatchObject({
      name: 'This machine',
      isDefault: true,
    });
  });

  it('mirrors only the default heartbeat to settings and stores no extra field', async () => {
    const leak = `cf_run_${'x'.repeat(30)}`;
    const envReply = await (await beat(api.runnerToken, { apiKey: 'sk-ant-leak' })).json();
    expect(envReply.isDefault).toBe(true);
    const remoteReply = await (await beat(remote.token, { errors: [`saw ${leak}`] })).json();
    expect(remoteReply.isDefault).toBe(false);
    const [{ health }] = await sql`SELECT health FROM runners WHERE id=${remote.id}`;
    expect(JSON.stringify(health)).not.toContain(leak);
    const [{ value }] = await sql`SELECT value FROM settings WHERE key='runner'`;
    expect(JSON.stringify(value)).not.toContain('sk-ant-leak');
    expect(value.errors).toBeUndefined();
  });

  it('binds projects and routes each command only to its runner', async () => {
    const make = async (name: string, runnerId?: string) => {
      const res = await admin('/projects', { name, path: `/test/runners-${suffix}`, runnerId });
      expect(res.status).toBe(201);
      return (await res.json()).id as string;
    };
    // The same path on two machines is two projects.
    projects.env = await make('env');
    projects.remote = await make('remote', remote.id);
    const envCommand = await command(await run(projects.env, 'running'));
    const remoteCommand = await command(await run(projects.remote, 'running'));
    const hostCommand = await command(null);
    expect((await admin(`/projects/${projects.remote}/observe`, {})).status).toBe(202);
    const [observe] =
      await sql`SELECT id FROM commands WHERE type='observe' AND runner_id=${remote.id}`;

    const env = await pendingFor(api.runnerToken);
    expect(env).toEqual(expect.arrayContaining([envCommand, hostCommand]));
    expect(env).not.toContain(remoteCommand);
    expect(env).not.toContain(observe.id);
    expect((await pendingFor(remote.token)).sort()).toEqual([remoteCommand, observe.id].sort());

    expect((await runner(remote.token, `commands/${envCommand}/ack`, {})).status).toBe(200);
    expect((await sql`SELECT status FROM commands WHERE id=${envCommand}`)[0].status).toBe(
      'pending',
    );
    await runner(remote.token, `commands/${remoteCommand}/ack`, {});
    expect((await sql`SELECT status FROM commands WHERE id=${remoteCommand}`)[0].status).toBe(
      'accepted',
    );
    await sql`UPDATE commands SET status='done' WHERE id IN (${envCommand}, ${hostCommand}, ${observe.id})`;
  });

  it('refuses host-level reports and foreign events from a non-default runner', async () => {
    for (const endpoint of ['catalog', 'plugins', 'mcp-catalog', 'reverts', 'import'])
      expect((await runner(remote.token, endpoint, [])).status, endpoint).toBe(403);
    const projectsSeen = await (await runner(remote.token, 'projects')).json();
    expect(projectsSeen).toEqual([{ id: projects.remote, path: `/test/runners-${suffix}` }]);

    const foreign = event(await run(projects.env, 'running'), { status: 'completed' });
    const res = await runner(remote.token, 'events', [foreign]);
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe(foreignRunError);
    expect(await sql`SELECT 1 FROM events WHERE id=${foreign.id}`).toHaveLength(0);
    const own = event(await run(projects.remote, 'dispatching'), { status: 'running' });
    expect((await runner(remote.token, 'events', [own])).status).toBe(200);
    expect((await status(own.runId)).status).toBe('running');
  });

  it('lets a project runner report its own project files and the tests sent to it (#55)', async () => {
    const files = (projectId: string, lines: number) => ({
      projects: [{ projectId, lines, characters: lines * 10 }],
      errors: [],
      skills: [{ projectId, slugs: [`skill-${lines}`] }],
    });
    expect((await runner(api.runnerToken, 'project-files', files(projects.env, 1))).status).toBe(
      200,
    );
    // The remote runner's report keeps the env entry and drops the project it does not own.
    const mixed = files(projects.remote, 2);
    mixed.projects.push(files(projects.env, 99).projects[0]);
    expect((await runner(remote.token, 'project-files', mixed)).status).toBe(200);
    const [stored] = await sql`SELECT value FROM settings WHERE key='projectFiles'`;
    const lines = Object.fromEntries(stored.value.projects.map((p: any) => [p.projectId, p.lines]));
    expect(lines).toMatchObject({ [projects.env]: 1, [projects.remote]: 2 });
    expect(stored.value.skills).toHaveLength(2);

    // A key sealed to the remote runner's key is tested there, and only there.
    const keyId = randomUUID().replace(/-/g, '').slice(0, 16);
    const sealKey = { keyId, publicKey: 'A'.repeat(88) };
    expect((await beat(remote.token, { sealKey })).status).toBe(200);
    const [connection] =
      await sql`INSERT INTO connections(name,kind,sealed_secret,key_id) VALUES(${'Sealed ' + suffix},'github_token',${Buffer.from('ciphertext')},${keyId}) RETURNING id`;
    expect((await admin(`/connections/${connection.id}/test`, {})).status).toBe(202);
    const [test] =
      await sql`SELECT id, runner_id FROM commands WHERE type='connection.test' AND payload->>'connectionId'=${connection.id}`;
    expect(test.runner_id).toBe(remote.id);
    expect(await pendingFor(remote.token)).toContain(test.id);
    const result = { commandId: test.id, accountLabel: 'octo', error: null };
    // The default runner may not answer a test sent elsewhere.
    await runner(api.runnerToken, `connections/${connection.id}/test`, result);
    expect(
      (await sql`SELECT checked_at FROM connections WHERE id=${connection.id}`)[0].checked_at,
    ).toBeNull();
    expect((await runner(remote.token, `connections/${connection.id}/test`, result)).status).toBe(
      200,
    );
    expect(
      (await sql`SELECT account_label FROM connections WHERE id=${connection.id}`)[0].account_label,
    ).toBe('octo');
    await sql`UPDATE commands SET status='done' WHERE id=${test.id}`;
  });

  it('holds only the offline runner’s queued run', async () => {
    await sql`UPDATE runners SET health = jsonb_set(health, '{lastSeen}', '"2020-01-01T00:00:00Z"') WHERE id=${remote.id}`;
    await beat(api.runnerToken);
    const waiting = await run(projects.remote);
    const ready = await run(projects.env);
    await service.dispatch();
    expect(await status(waiting)).toEqual({ status: 'queued', reason: 'runner_offline' });
    expect(await status(ready)).toEqual({ status: 'dispatching', reason: null });
    await beat(remote.token);
    await service.dispatch();
    expect((await status(waiting)).status).toBe('dispatching');
  });

  it('refuses to move a project with active runs', async () => {
    const res = await admin(`/projects/${projects.remote}`, { runnerId: envId }, 'PATCH');
    expect(res.status).toBe(409);
  });

  it('moves host-level work to another default and back', async () => {
    expect((await admin(`/runners/${remote.id}/default`, {})).status).toBe(200);
    expect((await (await beat(api.runnerToken)).json()).isDefault).toBe(false);
    expect((await runner(api.runnerToken, 'catalog', [])).status).toBe(403);
    expect((await admin(`/runners/${envId}/default`, {})).status).toBe(200);
    expect((await (await beat(api.runnerToken)).json()).isDefault).toBe(true);
  });

  it('revokes: 401 next call, active runs interrupted and never re-queued', async () => {
    expect((await admin(`/runners/${envId}/revoke`, {})).status).toBe(409);
    const [task] =
      await sql`INSERT INTO tasks(title,status) VALUES('Remote task','in_progress') RETURNING id`;
    const active = await run(projects.remote, 'running', task.id);
    const res = await admin(`/runners/${remote.id}/revoke`, {});
    expect(res.status).toBe(200);
    expect((await beat(remote.token)).status).toBe(401);
    expect(await status(active)).toMatchObject({ status: 'interrupted' });
    expect((await sql`SELECT status FROM tasks WHERE id=${task.id}`)[0].status).toBe('blocked');
    await service.dispatch();
    expect(await status(active)).toMatchObject({ status: 'interrupted' });
    expect(
      await sql`SELECT 1 FROM commands WHERE run_id=${active} AND status='pending'`,
    ).toHaveLength(0);
    expect(
      (
        await sql`SELECT count(*)::int AS n FROM runs WHERE project_id=${projects.remote} AND status IN ('dispatching','running','waiting_approval')`
      )[0].n,
    ).toBe(0);
    // A revoked runner cannot take a project.
    expect(
      (await admin(`/projects/${projects.env}`, { runnerId: remote.id }, 'PATCH')).status,
    ).toBe(400);
  });

  it('trades a setup code once for a new token and keeps the runner (#269)', async () => {
    const post = (code: string) =>
      fetch(`${api.base}/api/v1/runner/setup`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code }),
      });
    const { runner: added, token } = await (
      await admin('/runners', { name: `setup-${suffix}` })
    ).json();
    const newCode = async () => {
      const res = await admin(`/runners/${added.id}/setup-code`, undefined, 'POST');
      expect(res.status).toBe(201);
      return (await res.json()).code as string;
    };
    const listed = async () =>
      (await (await admin('/runners')).json()).find((r: any) => r.id === added.id);
    try {
      const replaced = await newCode();
      const code = await newCode();
      expect(await listed()).toMatchObject({ canSetUp: true, setupPending: true });
      expect((await post(replaced)).status).toBe(401);
      // The old token works until the code is used; of two uses at once one wins.
      expect((await beat(token)).status).toBe(200);
      const uses = await Promise.all([post(code.toLowerCase()), post(code)]);
      expect(uses.map((r) => r.status).sort()).toEqual([200, 401]);
      const given = await uses.find((r) => r.ok)!.json();
      expect(given.name).toBe(`setup-${suffix}`);
      expect((await beat(token)).status).toBe(401);
      expect((await beat(given.token)).status).toBe(200);
      expect(await listed()).toMatchObject({
        setupPending: false,
        prefix: given.token.slice(0, 12),
      });

      // The runner of this build, for a runner only.
      const bundle = await runner(given.token, 'bundle');
      expect(bundle.headers.get('content-type')).toContain('gzip');
      expect((await bundle.arrayBuffer()).byteLength).toBeGreaterThan(10_000);
      const version = bundle.headers.get('x-runner-version');
      expect(version).toMatch(/^[0-9a-f]{16}$/);
      expect(((await (await beat(given.token)).json()) as any).runnerVersion).toBe(version);
      expect((await runner(token, 'bundle')).status).toBe(401);
      expect((await admin('/runner/bundle')).status).toBe(401);
      const script = await fetch(`${api.base}/api/v1/runner/install.sh`);
      expect(await script.text()).toMatch(/^#!\/usr\/bin\/env bash/);

      const late = await newCode();
      await sql`UPDATE runners SET setup_expires_at=now() - interval '1 second' WHERE id=${added.id}`;
      expect((await listed()).setupPending).toBe(false);
      expect((await post(late)).status).toBe(401);

      const unused = await newCode();
      expect((await admin(`/runners/${added.id}/revoke`, {})).status).toBe(200);
      expect((await post(unused)).status).toBe(401);
      expect((await admin(`/runners/${added.id}/setup-code`, undefined, 'POST')).status).toBe(409);
    } finally {
      await admin(`/runners/${added.id}`, undefined, 'DELETE');
    }
    // Its token is RUNNER_TOKEN in .env, which nothing here can change.
    expect((await admin(`/runners/${envId}/setup-code`, undefined, 'POST')).status).toBe(409);
  });

  it('renames a runner (#269)', async () => {
    const rename = (id: string, name: string) => admin(`/runners/${id}`, { name }, 'PATCH');
    expect((await rename(envId, 'Renamed')).status).toBe(200);
    expect((await (await admin('/runners')).json()).find((r: any) => r.id === envId).name).toBe(
      'Renamed',
    );
    expect((await rename(envId, 'This machine')).status).toBe(200);
    expect((await rename(envId, ' ')).status).toBe(400);
    expect((await rename(randomUUID(), 'x')).status).toBe(404);
  });

  it('deletes only an added, non-default runner without projects, and never its history', async () => {
    const remove = (id: string) => admin(`/runners/${id}`, undefined, 'DELETE');
    const message = async (res: Response) => (await res.json()).error as string;
    expect((await remove(randomUUID())).status).toBe(404);
    const refused = await remove(envId);
    expect(refused.status).toBe(409);
    expect(await message(refused)).toContain('default runner');

    // The env runner stays even while another one is the default.
    const { runner: spare, token } = await (
      await admin('/runners', { name: `spare-${suffix}` })
    ).json();
    expect((await admin(`/runners/${spare.id}/default`, {})).status).toBe(200);
    expect(await message(await remove(envId))).toContain('RUNNER_TOKEN');
    expect((await admin(`/runners/${envId}/default`, {})).status).toBe(200);

    // Bound projects block it, and are named.
    await sql`UPDATE projects SET archived_at=now() WHERE id=${projects.remote}`;
    const bound = await remove(remote.id);
    expect(bound.status).toBe(409);
    expect(await message(bound)).toContain('remote (archived)');
    await sql`UPDATE projects SET archived_at=NULL, path=path || '-moved' WHERE id=${projects.remote}`;
    expect((await admin(`/projects/${projects.remote}`, { runnerId: envId }, 'PATCH')).status).toBe(
      200,
    );
    const runs = async () =>
      (await sql`SELECT count(*)::int AS n FROM runs WHERE project_id=${projects.remote}`)[0].n;
    const before = await runs();
    expect(before).toBeGreaterThan(0);

    // A command left for it goes too, so the default runner never picks it up.
    const [left] =
      await sql`INSERT INTO commands(type,payload,runner_id) VALUES('observe','{}'::jsonb,${remote.id}) RETURNING id`;
    expect((await remove(remote.id)).status).toBe(200);
    expect(await runs()).toBe(before);
    expect(await sql`SELECT 1 FROM commands WHERE id=${left.id}`).toHaveLength(0);

    // A live one needs no revoke first; its token is refused from the next call.
    expect((await beat(token)).status).toBe(200);
    expect((await remove(spare.id)).status).toBe(200);
    expect((await beat(token)).status).toBe(401);
    const ids = (await (await admin('/runners')).json()).map((r: any) => r.id);
    expect(ids).not.toContain(remote.id);
    expect(ids).not.toContain(spare.id);
  });
});
