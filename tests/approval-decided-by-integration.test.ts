import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mcpTestsEnabled, startMcpApi } from './fixtures/mcp-api';
import { testAccount } from '../scripts/sign-in.mjs';

/** #13: who decided an approval, recorded from the signed-in user and shown on the run. */
describe.skipIf(!mcpTestsEnabled)('approvals record who decided (#13)', () => {
  let api: Awaited<ReturnType<typeof startMcpApi>>;
  let sql: any, projectId: string, userId: string, username: string;
  const post = (path: string, body: object) =>
    fetch(`${api.base}/api/v1${path}`, {
      method: 'POST',
      headers: { ...api.session, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const run = async (status: string, reason: string | null = null) =>
    (
      await sql`INSERT INTO runs(project_id,provider,prompt,input,status,reason)
        VALUES(${projectId},'claude','fixture',${sql.json({ projectId })},${status},${reason}) RETURNING id`
    )[0].id as string;
  const ask = async (runId: string, request: object) =>
    (
      await sql`INSERT INTO approvals(id,run_id,request) VALUES(${randomUUID()},${runId},${sql.json(request)}) RETURNING id`
    )[0].id as string;
  const decider = async (id: string) =>
    (await sql`SELECT decision, decided_by FROM approvals WHERE id=${id}`)[0];
  const detail = async (runId: string) =>
    (await fetch(`${api.base}/api/v1/runs/${runId}`, { headers: api.session })).json();

  beforeAll(async () => {
    api = await startMcpApi();
    sql = api.sql;
    ({ username } = testAccount());
    [{ id: userId }] = await sql`SELECT id FROM users WHERE username=${username}`;
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'decided-by',${'/test/' + projectId})`;
  });
  afterAll(() => api?.stop());

  it('migration 0072 rolls back and applies again', async () => {
    const { migrate, rollback } = await import('../apps/api/src/migrate');
    const column = () =>
      sql`SELECT 1 FROM information_schema.columns WHERE table_name='approvals' AND column_name='decided_by'`;
    await rollback(71);
    expect(await column()).toHaveLength(0);
    await migrate();
    expect(await column()).toHaveLength(1);
  });

  it('stores the signed-in user on a permission and a routine decision', async () => {
    const permissionRun = await run('waiting_approval');
    const permission = await ask(permissionRun, {
      toolName: 'Bash',
      input: { command: 'npm test' },
    });
    expect((await post(`/approvals/${permission}`, { decision: 'deny' })).status).toBe(200);
    expect(await decider(permission)).toEqual({ decision: 'deny', decided_by: userId });

    const routineRun = await run('queued', 'confirm');
    const routine = await ask(routineRun, { kind: 'routine', title: 'Run Triage now?' });
    expect((await post(`/approvals/${routine}`, { decision: 'allow' })).status).toBe(200);
    expect(await decider(routine)).toEqual({ decision: 'allow', decided_by: userId });

    const { approvals } = await detail(permissionRun);
    expect(approvals).toEqual([
      expect.objectContaining({
        id: permission,
        decision: 'deny',
        decidedBy: username,
        recorded: true,
        title: 'Bash: npm test',
      }),
    ]);
    expect(approvals[0].resolvedAt).toBeTruthy();
  });

  it('leaves the decider empty when cancelling the run refuses its approval', async () => {
    const runId = await run('queued', 'budget');
    const budget = await ask(runId, { kind: 'budget', title: 'Budget limit reached: Daily' });
    expect((await post(`/runs/${runId}/cancel`, {})).status).toBe(200);
    expect(await decider(budget)).toEqual({ decision: 'deny', decided_by: null });
    const { approvals } = await detail(runId);
    expect(approvals).toEqual([
      expect.objectContaining({
        decidedBy: null,
        recorded: true,
        title: 'Budget limit reached: Daily',
      }),
    ]);
  });
});
