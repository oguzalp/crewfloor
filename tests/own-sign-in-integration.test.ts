import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { defaultPermissions } from '../packages/shared/src';
import { mcpTestsEnabled, startApiProcess } from './fixtures/mcp-api';

/** #272: on a hosted control plane a runner's own sign-ins pay only for runs their owner started. */
describe.skipIf(!mcpTestsEnabled)('own CLI sign-ins on hosted', () => {
  let api: Awaited<ReturnType<typeof startApiProcess>>;
  let sql: any;
  let config: typeof import('../apps/api/src/config').config;
  let service: typeof import('../apps/api/src/service');
  let workflows: typeof import('../apps/api/src/workflows');
  const suffix = randomUUID().slice(0, 8);
  const projectId = randomUUID();
  const runnerId = randomUUID();
  const role = `Signer ${suffix}`;
  const people = { owner: { id: '', cookie: '' }, admin: { id: '', cookie: '' } };
  const agents = { claude: '', codex: '', none: '' };

  const call = (who: { cookie: string }, method: string, path: string, body?: object) =>
    fetch(`${api.base}/api/v1${path}`, {
      method,
      headers: {
        cookie: who.cookie,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
        'idempotency-key': randomUUID(),
      },
      ...(body && { body: JSON.stringify(body) }),
    });
  const launch = async (who: { cookie: string }, body: object) => {
    const res = await call(who, 'POST', '/runs', { projectId, prompt: 'own', ...body });
    return { status: res.status, body: (await res.json()) as any };
  };
  const edit = (who: { cookie: string }, body: object) =>
    call(who, 'PATCH', `/runners/${runnerId}`, body);
  const listed = async (who: { cookie: string }) =>
    ((await (await call(who, 'GET', '/runners')).json()) as any[]).find((r) => r.id === runnerId);
  const setOwner = (id: string | null) =>
    sql`UPDATE runners SET sign_in_owner_id=${id} WHERE id=${runnerId}`;
  const agent = async (runtime: string, kind: string | null) => {
    const [c] = kind
      ? await sql`INSERT INTO connections(name,kind) VALUES(${'Own ' + randomUUID()},${kind}) RETURNING id`
      : [{ id: null }];
    const [a] = await sql`INSERT INTO agents(name,role,runtime,permissions,connection_id)
      VALUES(${'Own ' + randomUUID()},${kind === 'claude_local_login' ? role : 'Other'},${runtime},${sql.json(defaultPermissions)},${c.id}) RETURNING id`;
    return a.id as string;
  };
  const addWorkflow = async (by: string | null) => {
    const [w] = await sql`INSERT INTO workflows(name,project_id,enabled,switched_on_by)
      VALUES(${'Own ' + randomUUID()},${projectId},true,${by}) RETURNING id`;
    await sql`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition)
      VALUES(${w.id},0,'Do','role',${role},'Do {{task.title}}',${sql.json({ on_complete: { end: true } })})`;
    const [t] = await sql`INSERT INTO tasks(title) VALUES(${'Own ' + suffix}) RETURNING id`;
    return { workflowId: w.id as string, taskId: t.id as string };
  };

  beforeAll(async () => {
    api = await startApiProcess({ CREWFLOOR_HOSTED: 'true', RUNNER_TOKEN: '' });
    sql = api.sql;
    ({ config } = await import('../apps/api/src/config'));
    service = await import('../apps/api/src/service');
    workflows = await import('../apps/api/src/workflows');
    await sql`DELETE FROM users`;
    const password = 'own sign-in password 1';
    const enter = async (path: string, body: object) => {
      const res = await fetch(`${api.base}/api/v1/auth/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...body, password }),
      });
      expect(res.status).toBe(200);
      const cookie = res.headers.get('set-cookie')!.split(';')[0];
      return { cookie, id: ((await res.json()) as any).user.id as string };
    };
    people.owner = await enter('setup', { appToken: api.appToken, username: `o-${suffix}` });
    const { link } = (await (
      await call(people.owner, 'POST', '/invites', { role: 'admin' })
    ).json()) as any;
    people.admin = await enter(`invite/${link.split('/invite/')[1]}`, { username: `a-${suffix}` });
    const [{ workspace_id }] = await sql`SELECT workspace_id FROM runners LIMIT 1`;
    await sql`INSERT INTO runners(id,workspace_id,name,token_hash,prefix)
      VALUES(${runnerId},${workspace_id},${'Own ' + suffix},${randomUUID()},'cf_run_x')`;
    await sql`INSERT INTO projects(id,name,path,runner_id)
      VALUES(${projectId},${'own ' + suffix},${'/test/' + projectId},${runnerId})`;
    agents.claude = await agent('claude', 'claude_local_login');
    agents.codex = await agent('codex', 'codex_local_login');
    agents.none = await agent('claude', null);
  });
  afterAll(async () => {
    config.hosted = false;
    await sql`UPDATE runs SET status='completed' WHERE project_id=${projectId}`;
    await sql`UPDATE workflow_instances SET status='cancelled'
      WHERE task_id IN (SELECT id FROM tasks WHERE title=${'Own ' + suffix})`;
    await sql`DELETE FROM schedules WHERE data->'launch'->>'projectId'=${projectId}`;
    await sql`DELETE FROM users`;
    await api.stop();
  });

  it('starts refused, and each person can switch on only their own', async () => {
    expect((await listed(people.owner)).signIn).toBe('off');
    const off = await launch(people.owner, { agentId: agents.claude });
    expect(off.status).toBe(400);
    expect(off.body.error).toMatch(/Claude Code sign-in on runner .* not switched on/);

    expect((await edit(people.owner, { signIn: 'mine' })).status).toBe(200);
    expect(await listed(people.owner)).toMatchObject({ signIn: 'mine' });
    expect(await listed(people.admin)).toMatchObject({
      signIn: 'other',
      signInOwner: `o-${suffix}`,
    });
    expect((await edit(people.admin, { signIn: 'mine' })).status).toBe(409);
    expect((await edit(people.admin, { name: `Own ${suffix} b` })).status).toBe(200);
    expect((await listed(people.owner)).signIn).toBe('mine');
    // An admin can switch another's off, and then it is nobody's.
    expect((await edit(people.admin, { signIn: 'off' })).status).toBe(200);
    expect((await listed(people.owner)).signIn).toBe('off');
  });

  it('pays for the runs of its owner only, for Claude Code, Codex and no connection', async () => {
    await setOwner(people.owner.id);
    for (const agentId of Object.values(agents)) {
      const mine = await launch(people.owner, { agentId });
      expect(mine.status).toBe(201);
      const [run] = await sql`SELECT started_by FROM runs WHERE id=${mine.body.id}`;
      expect(run.started_by).toBe(people.owner.id);
      const before = (await sql`SELECT count(*)::int AS n FROM runs`)[0].n;
      const theirs = await launch(people.admin, { agentId });
      expect(theirs.status).toBe(400);
      expect(theirs.body.error).toMatch(/Only the person who owns the (Claude Code|Codex) sign-in/);
      expect((await sql`SELECT count(*)::int AS n FROM runs`)[0].n).toBe(before);
    }
    // Without an agent there is still nobody's permission to go by.
    expect((await launch(people.owner, { provider: 'claude' })).status).toBe(400);
  });

  it('counts an API token as the person who made it', async () => {
    await setOwner(people.owner.id);
    const start = async (who: { cookie: string }) => {
      const made = await call(who, 'POST', '/api-tokens', {
        name: `own ${randomUUID()}`,
        scopes: ['read', 'runs:write'],
      });
      const { token } = (await made.json()) as any;
      const res = await fetch(`${api.base}/api/v1/runs`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        },
        body: JSON.stringify({ projectId, prompt: 'token', agentId: agents.claude }),
      });
      return res.status;
    };
    expect(await start(people.owner)).toBe(201);
    expect(await start(people.admin)).toBe(400);
  });

  it('clears the owner when another person makes a setup command or the owner leaves', async () => {
    await setOwner(people.owner.id);
    const code = (who: { cookie: string }) =>
      call(who, 'POST', `/runners/${runnerId}/setup-code`, {});
    expect((await code(people.owner)).status).toBe(201);
    expect((await listed(people.owner)).signIn).toBe('mine');
    expect((await code(people.admin)).status).toBe(201);
    expect((await listed(people.owner)).signIn).toBe('off');

    const [gone] =
      await sql`INSERT INTO users(username,password_hash) VALUES(${'g-' + suffix},'x') RETURNING id`;
    await setOwner(gone.id);
    await sql`DELETE FROM users WHERE id=${gone.id}`;
    expect((await listed(people.owner)).signIn).toBe('off');
  });

  it('checks again when a queued run starts', async () => {
    await setOwner(people.owner.id);
    const { body } = await launch(people.owner, { agentId: agents.claude });
    await setOwner(people.admin.id);
    await sql`UPDATE runs SET status='completed' WHERE status IN ('dispatching','running','waiting_approval')
      OR (status='queued' AND id<>${body.id})`;
    await sql`UPDATE runners SET last_seen_at=now(), health=${sql.json({ lastSeen: new Date().toISOString() })}
      WHERE id=${runnerId}`;
    config.hosted = true;
    try {
      await service.dispatch();
    } finally {
      config.hosted = false;
    }
    const [run] = await sql`SELECT status, error FROM runs WHERE id=${body.id}`;
    expect(run.status).toBe('failed');
    expect(run.error).toMatch(/Only the person who owns/);
    expect(await sql`SELECT 1 FROM commands WHERE payload->>'runId'=${body.id}`).toHaveLength(0);
  });

  it('gives every step of a workflow to the person who started it', async () => {
    await setOwner(people.owner.id);
    config.hosted = true;
    try {
      const own = await addWorkflow(null);
      await workflows.startInstance(own.workflowId, own.taskId, people.owner.id);
      const [run] = await sql`SELECT started_by FROM runs WHERE task_id=${own.taskId}`;
      expect(run.started_by).toBe(people.owner.id);

      for (const by of [people.admin.id, null]) {
        const other = await addWorkflow(null);
        await workflows.startInstance(other.workflowId, other.taskId, by).catch(() => {});
        expect(await sql`SELECT 1 FROM runs WHERE task_id=${other.taskId}`).toHaveLength(0);
      }
    } finally {
      config.hosted = false;
    }
  });

  it('runs a schedule as the person who last switched it on', async () => {
    await setOwner(people.owner.id);
    const made = await call(people.owner, 'POST', '/schedules', {
      name: `own ${suffix}`,
      kind: 'cron',
      cron: '0 3 * * *',
      timezone: 'UTC',
      enabled: true,
      launch: { projectId, prompt: 'nightly', agentId: agents.claude },
    });
    expect(made.status).toBe(201);
    const { id } = (await made.json()) as any;
    const due = async () => {
      await sql`UPDATE schedules SET next_at=now() - interval '1 second' WHERE id=${id}`;
      config.hosted = true;
      try {
        await service.scheduleTick();
      } finally {
        config.hosted = false;
      }
      return sql`SELECT started_by FROM runs WHERE schedule_id=${id}`;
    };
    expect(await due()).toEqual([{ started_by: people.owner.id }]);

    await sql`UPDATE runs SET status='completed' WHERE schedule_id=${id}`;
    for (const enabled of [false, true])
      expect((await call(people.admin, 'PATCH', `/schedules/${id}`, { enabled })).status).toBe(200);
    expect(await due()).toHaveLength(1);
    const [row] = await sql`SELECT enabled, disabled_reason FROM schedules WHERE id=${id}`;
    expect(row.enabled).toBe(false);
    expect(row.disabled_reason).toMatch(/Only the person who owns/);
  });

  it('asks nobody when Crewfloor is not hosted', async () => {
    await setOwner(null);
    const { id } = await service.enqueueRun({ projectId, prompt: 'p', agentId: agents.claude });
    expect(id).toBeTruthy();
  });
});
