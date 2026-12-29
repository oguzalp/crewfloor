import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
// Opt-in like integration.test.ts: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

/**
 * Seeded history in June 2027 (other suites write 2029+ or now), period [Jun 1, Jun 8) UTC.
 * Task 1: Ada develops, Quinn fails it (QA return), Ada fixes, Quinn's review fails to run, the
 * retried review passes Ada's fix; a merge run merges it and the workflow ends a day after start.
 * Task 2: Ada is interrupted, then develops; Quinn fails it and the loop limit escalates.
 * Task 3: Ada's run late on Jun 3 UTC (Jun 4 in Berlin) ends a no-merge workflow 3 h later.
 */
describe.skipIf(!enabled)('Agent quality metrics on PostgreSQL (#59a)', () => {
  let sql: any, metrics: any, report: any;
  let projectId: string, ada: string, quinn: string, nora: string, zed: string;
  const runIds: Record<string, string> = {};
  const from = '2027-06-01T00:00:00Z';
  const to = '2027-06-08T00:00:00Z';
  const permissions = {
    read: 'allow',
    write: 'allow',
    bash: 'ask',
    push: 'deny',
    merge: 'deny',
    external: 'ask',
  };

  const agent = async (name: string, archived = false) =>
    (
      await sql`INSERT INTO agents(name,runtime,permissions,archived_at) VALUES(${name + ' ' + randomUUID().slice(0, 6)},'claude',${sql.json(permissions)},${archived ? new Date() : null}) RETURNING id`
    )[0].id as string;
  const workflow = async () => {
    const [w] =
      await sql`INSERT INTO workflows(name,project_id,loop_limit) VALUES(${'Metrics ' + randomUUID()},${projectId},1) RETURNING id`;
    const steps: [string, string, object][] = [
      ['Develop', 'role', { on_complete: { step: 'QA' } }],
      ['QA', 'role', { on_verdict: { pass: { step: 'Merge' }, fail: { back: 'Develop' } } }],
      // A role step: merge_gate rows block the 0020/0024 down files other suites run; the metric
      // reads only runs.input.merge.
      ['Merge', 'role', { on_complete: { end: true } }],
    ];
    const ids: Record<string, string> = {};
    for (const [i, [name, kind, transition]] of steps.entries())
      ids[name] = (
        await sql`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition) VALUES(${w.id},${i},${name},${kind},'dev','Do it',${sql.json(transition)}) RETURNING id`
      )[0].id;
    return { id: w.id as string, steps: ids };
  };
  const instance = async (workflowId: string, status: string) => {
    const [t] = await sql`INSERT INTO tasks(title) VALUES('Metrics task') RETURNING id`;
    const [i] =
      await sql`INSERT INTO workflow_instances(workflow_id,task_id,status) VALUES(${workflowId},${t.id},${status}) RETURNING id`;
    return { taskId: t.id as string, instanceId: i.id as string };
  };
  const run = async (
    key: string,
    o: {
      agentId: string | null;
      at: string;
      status?: string;
      verdict?: string;
      costs?: (number | null)[];
      flow?: { taskId: string; instanceId: string; stepId: string };
      merge?: boolean;
    },
  ) => {
    const id = randomUUID();
    const input = {
      projectId,
      ...(o.flow ? { workflowInstanceId: o.flow.instanceId, stepId: o.flow.stepId } : {}),
      ...(o.merge ? { merge: { owner: 'o', repo: 'r', number: 1 } } : {}),
    };
    await sql`INSERT INTO runs(id,project_id,task_id,provider,prompt,status,input,agent_id,verdict,created_at,updated_at)
      VALUES(${id},${projectId},${o.flow?.taskId ?? null},'claude','metrics fixture',${o.status ?? 'completed'},${sql.json(input)},${o.agentId},${o.verdict ?? null},${o.at},${o.at})`;
    for (const [n, cost] of (o.costs ?? []).entries())
      await sql`INSERT INTO run_usage(run_id,source,model,input_tokens,output_tokens,reported,cost_usd,billing,event_id,event_sequence)
        VALUES(${id},${'s' + n},'m',1,1,'{}',${cost},'api',${randomUUID()},1)`;
    runIds[key] = id;
    return id;
  };
  const end = (instanceId: string, fromRunId: string, at: string) =>
    sql`INSERT INTO handoffs(instance_id,from_run_id,reason,created_at) VALUES(${instanceId},${fromRunId},'end',${at})`;
  const metricsOf = (agentId: string) =>
    report.agents.find((a: { agentId: string }) => a.agentId === agentId);

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    metrics = await import('../apps/api/src/metrics');
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'metrics',${'/test/' + projectId})`;
    [ada, quinn, nora, zed] = [
      await agent('Ada'),
      await agent('Quinn'),
      await agent('Nora'),
      await agent('Zed', true),
    ];
    const w = await workflow();
    const t1 = await instance(w.id, 'done');
    const f1 = (step: string) => ({ ...t1, stepId: w.steps[step] });
    await run('r0', { agentId: ada, at: from }); // on `from`: counted
    await run('r1', { agentId: ada, at: '2027-06-01T10:00:00Z', costs: [1], flow: f1('Develop') });
    await run('r2', {
      agentId: quinn,
      at: '2027-06-01T11:00:00Z',
      verdict: 'fail',
      costs: [0.5],
      flow: f1('QA'),
    });
    await run('r3', {
      agentId: ada,
      at: '2027-06-01T12:00:00Z',
      costs: [1.5, 0.5],
      flow: f1('Develop'),
    });
    await run('r4', {
      agentId: quinn,
      at: '2027-06-01T13:00:00Z',
      status: 'failed',
      flow: f1('QA'),
    });
    await run('r5', {
      agentId: quinn,
      at: '2027-06-01T14:00:00Z',
      verdict: 'pass',
      flow: f1('QA'),
    });
    const merge = await run('m1', {
      agentId: null,
      at: '2027-06-02T09:00:00Z',
      flow: f1('Merge'),
      merge: true,
    });
    await end(t1.instanceId, merge, '2027-06-02T10:00:00Z');

    const t2 = await instance(w.id, 'escalated');
    const f2 = (step: string) => ({ ...t2, stepId: w.steps[step] });
    await run('r7', {
      agentId: ada,
      at: '2027-06-03T10:00:00Z',
      status: 'interrupted',
      flow: f2('Develop'),
    });
    await run('r8', { agentId: ada, at: '2027-06-03T11:00:00Z', flow: f2('Develop') });
    await run('r9', {
      agentId: quinn,
      at: '2027-06-03T12:00:00Z',
      verdict: 'fail',
      flow: f2('QA'),
    });

    const t3 = await instance(w.id, 'done');
    const r11 = await run('r11', {
      agentId: ada,
      at: '2027-06-03T22:30:00Z',
      flow: { ...t3, stepId: w.steps.Develop },
    });
    await end(t3.instanceId, r11, '2027-06-04T01:30:00Z');

    await run('r10', { agentId: ada, at: to }); // on `to`: not counted
    report = await metrics.agentMetrics({ from: new Date(from), to: new Date(to) });
  });
  afterAll(async () => {
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  const ids = (...keys: string[]) => keys.map((k) => runIds[k]);

  it('counts runs, success rate and the Berlin-day series inside [from, to)', () => {
    const a = metricsOf(ada);
    expect(a.completed.value).toBe(5);
    expect([...a.completed.runIds].sort()).toEqual(ids('r0', 'r1', 'r3', 'r8', 'r11').sort());
    expect(a.failed.value).toBe(0);
    expect(a.interrupted).toEqual({ value: 1, runIds: ids('r7') });
    expect(a.successRate.value).toBeCloseTo(5 / 6);
    // r11 is 22:30 UTC on Jun 3, which is Jun 4 in Berlin.
    expect(a.daily).toEqual([
      { day: '2027-06-01', completed: 3, failed: 0, interrupted: 0 },
      { day: '2027-06-03', completed: 1, failed: 0, interrupted: 1 },
      { day: '2027-06-04', completed: 1, failed: 0, interrupted: 0 },
    ]);
    expect(metricsOf(quinn)).toMatchObject({
      completed: { value: 3 },
      failed: { value: 1, runIds: ids('r4') },
    });
    expect(metricsOf(quinn).successRate.value).toBeCloseTo(3 / 4);
  });

  it('credits a retried review to the author and counts QA returns, escalated loop included', () => {
    const a = metricsOf(ada);
    // r2 fail (judges r1), r5 pass (judges r3, skipping the failed review r4), r9 fail (judges r8).
    expect(a.reviewPassRate.value).toBeCloseTo(1 / 3);
    expect(a.reviewPassRate.runIds).toEqual(ids('r9', 'r5', 'r2'));
    expect(a.qaReturns).toEqual({ value: 2, runIds: ids('r9', 'r2') });
    // Nobody reviewed Quinn's work.
    expect(metricsOf(quinn).reviewPassRate).toEqual({ value: null, runIds: [] });
    expect(metricsOf(quinn).qaReturns).toEqual({ value: null, runIds: [] });
  });

  it('counts merged tasks, cost per merged task and median time to done', () => {
    const a = metricsOf(ada);
    expect(a.mergedTasks).toEqual({ value: 1, runIds: ids('m1') });
    expect(a.costPerMergedTaskUsd.value).toBe(3);
    expect([...a.costPerMergedTaskUsd.runIds].sort()).toEqual(ids('r1', 'r3').sort());
    // Task 1: 24 h from r1 to its end; task 3: 3 h.
    expect(a.medianTimeToDoneSeconds.value).toBe((86400 + 10800) / 2);
    expect([...a.medianTimeToDoneSeconds.runIds].sort()).toEqual(ids('m1', 'r11').sort());
    // Quinn's failed review r4 has no recorded usage: unknown, not 0.
    expect(metricsOf(quinn).mergedTasks.value).toBe(1);
    expect(metricsOf(quinn).costPerMergedTaskUsd).toEqual({ value: null, runIds: [] });
  });

  it('counts reverted merges only once every merge is checked (#174)', async () => {
    // m1 was never checked: unknown, not 0.
    expect(metricsOf(ada).revertedMerges).toEqual({ value: null, runIds: [] });
    const period = { from: new Date(from), to: new Date(to) };
    await sql`UPDATE runs SET revert_checked_at=now() WHERE id=${runIds.m1}`;
    let a = (await metrics.agentMetrics(period)).agents.find((x: any) => x.agentId === ada);
    expect(a.revertedMerges).toEqual({ value: 0, runIds: [] });
    await sql`UPDATE runs SET reverted_by='https://github.com/o/r/pull/2' WHERE id=${runIds.m1}`;
    const all = (await metrics.agentMetrics(period)).agents;
    a = all.find((x: any) => x.agentId === ada);
    expect(a.revertedMerges).toEqual({ value: 1, runIds: ids('m1') });
    expect(all.find((x: any) => x.agentId === quinn).revertedMerges.value).toBe(1);
  });

  it('adds team numbers per bucket, counting a shared task once (#201)', async () => {
    const at = { from: new Date(from), to: new Date(to) };
    expect((await metrics.agentMetrics(at)).team).toBeUndefined();
    const week = await metrics.agentMetrics({ ...at, bucket: 'week' });
    expect(week.team.buckets).toHaveLength(12);
    expect(week.team.buckets.slice(-2)).toEqual(['2027-05-31', '2027-06-07']);
    // r0 r1 r2 r3 r5 r8 r9 r11 completed, r4 failed, r7 interrupted; m1 has no agent.
    expect(week.team.series.slice(-2)).toEqual([
      { completed: 8, failed: 1, interrupted: 1 },
      { completed: 0, failed: 0, interrupted: 0 },
    ]);
    // Ada and Quinn both worked on the one merged task.
    expect(week.team).toMatchObject({
      mergedTasks: 1,
      revertedMerges: 1,
      medianTimeToDoneSeconds: (86400 + 10800) / 2,
      successRate: 0.8,
    });
    // Four weeks: the twelve before reach back to runs that other test files create today.
    const month = await metrics.agentMetrics({ ...at, bucket: 'week', count: 4 });
    expect(month.team).toMatchObject({ successRate: 0.8, previousSuccessRate: null });
    expect(week.agents.find((a: any) => a.agentId === ada).completed.value).toBe(5);
    // The running week alone is empty; the one before it holds the history.
    const running = await metrics.agentMetrics({ ...at, bucket: 'week', count: 1 });
    expect(running.team.buckets).toEqual(['2027-06-07']);
    expect(running.team).toMatchObject({ mergedTasks: 0, successRate: null });
    expect(running.agents.find((a: any) => a.agentId === ada).completed.value).toBeNull();
    const later = await metrics.agentMetrics({
      from: at.from,
      to: new Date('2027-07-05T12:00:00Z'),
      bucket: 'day',
    });
    // The 30 days before hold the history; r10 is in the current window.
    expect(later.team).toMatchObject({
      mergedTasks: 0,
      medianTimeToDoneSeconds: null,
      successRate: 1,
      previousSuccessRate: 0.8,
    });
  });

  it('gives null, never 0, for an agent with no data and hides archived agents without data', () => {
    const n = metricsOf(nora);
    for (const key of Object.keys(n).filter((k) => !['agentId', 'name', 'daily'].includes(k)))
      expect(n[key], key).toEqual({ value: null, runIds: [] });
    expect(n.daily).toEqual([]);
    expect(metricsOf(zed)).toBeUndefined();
  });

  it('moves with the period: a window after the history is all null', async () => {
    const later = await metrics.agentMetrics({
      from: new Date(to),
      to: new Date('2027-06-09T00:00:00Z'),
    });
    const a = later.agents.find((x: { agentId: string }) => x.agentId === ada);
    expect(a.completed).toEqual({ value: 1, runIds: ids('r10') });
    expect(a.reviewPassRate.value).toBeNull();
    expect(a.mergedTasks.value).toBe(0);
    // Worked but merged nothing: a real 0.
    expect(a.revertedMerges).toEqual({ value: 0, runIds: [] });
    expect(a.medianTimeToDoneSeconds.value).toBeNull();
  });
});
