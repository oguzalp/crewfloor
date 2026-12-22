import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mcpTestsEnabled, startApiProcess } from './fixtures/mcp-api';
import { signIn } from '../scripts/sign-in.mjs';

/** The real API process (#158); this test plays the runner. */
describe.skipIf(!mcpTestsEnabled)('new project from scratch', () => {
  let api: Awaited<ReturnType<typeof startApiProcess>>;
  let sql: any;
  let service: typeof import('../apps/api/src/service');
  let session: Record<string, string>;
  const suffix = Date.now().toString(36);
  const made: string[] = [];

  const admin = (path: string, body?: object, method = body ? 'POST' : 'GET') =>
    fetch(`${api.base}/api/v1${path}`, {
      method,
      headers: { ...session, 'content-type': 'application/json' },
      ...(body && { body: JSON.stringify(body) }),
    });
  const runner = (endpoint: string, body: unknown, token = api.runnerToken) =>
    fetch(`${api.base}/api/v1/runner/${endpoint}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const beat = () =>
    runner('heartbeat', {
      protocolVersion: 1,
      providers: {},
      activeRunIds: [],
      projectRoots: ['/srv/work'],
    });
  const create = async (body: object) => {
    const res = await admin('/projects/new', body);
    const project = await res.json();
    if (res.status === 201) made.push(project.id);
    return { status: res.status, project };
  };
  const commands = (projectId: string) =>
    sql`SELECT id, payload FROM commands WHERE type='project.create'
      AND payload->>'projectId'=${projectId} ORDER BY created_at`;
  const folder = async (projectId: string) =>
    (await sql`SELECT folder_status, folder_error FROM projects WHERE id=${projectId}`)[0];
  const answer = async (projectId: string, error: string | null, commandId?: string) =>
    runner(`projects/${projectId}/folder`, {
      commandId: commandId ?? (await commands(projectId)).at(-1).id,
      error,
    });
  const launch = (projectId: string) =>
    fetch(`${api.base}/api/v1/runs`, {
      method: 'POST',
      headers: {
        ...session,
        'content-type': 'application/json',
        'idempotency-key': randomUUID(),
      },
      body: JSON.stringify({ projectId, provider: 'claude', prompt: 'new project fixture' }),
    });

  beforeAll(async () => {
    api = await startApiProcess();
    sql = api.sql;
    service = await import('../apps/api/src/service');
    session = await signIn(api.base, { appToken: api.appToken });
    await sql`UPDATE runs SET status='completed' WHERE status IN ('queued','dispatching','running','waiting_approval')`;
  });
  afterAll(async () => {
    if (made.length) {
      await sql`UPDATE runs SET status='completed' WHERE project_id IN ${sql(made)}`;
      await sql`UPDATE projects SET folder_status='ready' WHERE id IN ${sql(made)}`;
    }
    await sql`DELETE FROM settings WHERE key='concurrency'`;
    await api.stop();
  });

  it('puts the folder under the first root and refuses runs until it is there', async () => {
    expect((await beat()).status).toBe(200);
    const { status, project } = await create({
      name: `Güz Kampanyası ${suffix}`,
      achieve: 'Reach 100 readers\nwith a weekly post',
    });
    expect(status).toBe(201);
    expect(project).toMatchObject({
      path: `/srv/work/guz-kampanyasi-${suffix}`,
      folderStatus: 'creating',
      runInPlace: true,
    });
    const [goal] = await sql`SELECT title, description FROM goals WHERE project_id=${project.id}`;
    expect(goal).toEqual({
      title: 'Reach 100 readers',
      description: 'Reach 100 readers\nwith a weekly post',
    });
    const [command] = await commands(project.id);
    expect(command.payload).toMatchObject({ projectId: project.id, path: project.path });

    const refused = await launch(project.id);
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toContain('still being made');

    expect((await answer(project.id, null)).status).toBe(200);
    expect((await folder(project.id)).folder_status).toBe('ready');
    // The CEO starts on the goal: a run, or a card that says why it cannot.
    const [ceo] = await sql`SELECT
      (SELECT count(*)::int FROM runs WHERE project_id=${project.id} AND input ? 'ceoGoalId') +
      (SELECT count(*)::int FROM ceo_plans WHERE project_id=${project.id} AND status='blocked') AS n`;
    expect(ceo.n).toBe(1);
    expect((await launch(project.id)).status).toBe(201);
    // A late failure of an earlier command does not take the folder away.
    await answer(project.id, 'late');
    expect(await folder(project.id)).toEqual({ folder_status: 'ready', folder_error: null });
    expect((await admin(`/projects/${project.id}/create-folder`, {})).status).toBe(409);
  });

  it('shows why the folder failed, retries, and removes the project with its goal', async () => {
    const { project } = await create({ name: `Failing ${suffix}`, achieve: 'Try' });
    await answer(project.id, '/srv/work/failing already exists');
    expect(await folder(project.id)).toEqual({
      folder_status: 'failed',
      folder_error: '/srv/work/failing already exists',
    });
    expect((await launch(project.id)).status).toBe(409);
    expect((await admin(`/projects/${project.id}/create-folder`, {})).status).toBe(202);
    expect(await folder(project.id)).toEqual({ folder_status: 'creating', folder_error: null });
    const sent = await commands(project.id);
    expect(sent).toHaveLength(2);
    expect(sent[1].payload).toEqual(sent[0].payload);

    expect((await admin(`/projects/${project.id}`, undefined, 'DELETE')).status).toBe(200);
    expect(await sql`SELECT id FROM goals WHERE title='Try'`).toHaveLength(0);
  });

  it('takes an answer only for its own command and from the runner it went to', async () => {
    const { project } = await create({ name: `Answer ${suffix}` });
    const { project: other } = await create({ name: `Other ${suffix}` });
    await answer(project.id, null, (await commands(other.id))[0].id);
    await answer(project.id, null, randomUUID());
    const minted = await (await admin('/runners', { name: `np-${suffix}` })).json();
    const stranger = await runner(
      `projects/${project.id}/folder`,
      { commandId: (await commands(project.id))[0].id, error: null },
      minted.token,
    );
    expect(stranger.status).toBe(200);
    expect((await folder(project.id)).folder_status).toBe('creating');
    await admin(`/runners/${minted.runner.id}/revoke`, {});
  });

  it('refuses the same folder twice and writes nothing for the second', async () => {
    const path = `/srv/work/twice-${suffix}`;
    expect((await create({ name: 'First', path })).status).toBe(201);
    const second = await create({ name: 'Second', path, achieve: `Twice ${suffix}` });
    expect(second.status).toBe(409);
    expect(await sql`SELECT id FROM goals WHERE title=${`Twice ${suffix}`}`).toHaveLength(0);
  });

  it('lets one run at a time into the folder; worktrees lift that', async () => {
    await sql`UPDATE runs SET status='completed' WHERE status IN ('queued','dispatching','running','waiting_approval')`;
    await sql`INSERT INTO settings(key,value) VALUES('concurrency',${sql.json({ maxRuns: 8 })})
      ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`;
    const { project } = await create({ name: `Queue ${suffix}` });
    await answer(project.id, null);
    const ids = [];
    for (let i = 0; i < 2; i++) ids.push((await (await launch(project.id)).json()).id);
    const state = async (id: string) =>
      (await sql`SELECT status, reason FROM runs WHERE id=${id}`)[0];
    await beat();
    await service.dispatch();
    expect(await state(ids[0])).toEqual({ status: 'dispatching', reason: null });
    expect(await state(ids[1])).toEqual({ status: 'queued', reason: 'folder_busy' });
    const [sent] = await sql`SELECT payload FROM commands WHERE run_id=${ids[0]}`;
    expect(sent.payload.runInPlace).toBe(true);

    const patched = await admin(`/projects/${project.id}`, { runInPlace: false }, 'PATCH');
    expect(patched.status).toBe(200);
    await service.dispatch();
    expect(await state(ids[1])).toEqual({ status: 'dispatching', reason: null });
  });
});
