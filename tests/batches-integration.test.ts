import { beforeAll, afterAll, beforeEach, describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
// Opt-in like integration.test.ts: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('Backlog batches on PostgreSQL (#133)', () => {
  let sql: any, workflows: any, service: any, batches: any, advance: any, sources: any;
  let projectId: string, role: string;
  const permissions = {
    read: 'allow',
    write: 'allow',
    bash: 'ask',
    push: 'deny',
    merge: 'deny',
    external: 'ask',
  };

  /** A tracker source fed one page the way the runner reports a GitHub sync. */
  type Issue = { n: number; labels?: string[]; body?: string; m?: number };
  const source = async (issues: Issue[]) => {
    const [row] =
      await sql`INSERT INTO task_sources(name,kind,next_sync_at) VALUES(${'Src ' + randomUUID()},'fake','infinity') RETURNING id`;
    await feed(row.id, issues);
    return row.id as string;
  };
  /** Another sync page of the source: new issues are imported, known ones updated. */
  const feed = (sourceId: string, issues: Issue[]) =>
    sources.applySyncResult(sourceId, {
      tasks: issues.map((i) => ({
        externalId: String(i.n),
        url: `https://github.com/o/r/issues/${i.n}`,
        title: `Issue ${i.n}`,
        description: i.body ?? '',
        status: 'new',
        labels: i.labels ?? [],
        milestone: i.m ?? 7,
      })),
      cursor: null,
      done: true,
    });
  const workflow = async () => {
    const [w] =
      await sql`INSERT INTO workflows(name,project_id,enabled) VALUES(${'Batch ' + randomUUID()},${projectId},true) RETURNING id`;
    await sql`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition) VALUES(${w.id},0,'Develop','role',${role},'Do {{task.title}}',${sql.json({ on_complete: { end: true } })})`;
    return w.id as string;
  };
  const create = async (sourceId: string, extra: object = {}) =>
    batches.createBatch({
      sourceId,
      projectId,
      workflowId: await workflow(),
      filter: { milestone: 7 },
      ...extra,
    });
  const items = async (batchId: string) =>
    sql`SELECT bi.*, t.external_id AS n FROM batch_items bi JOIN tasks t ON t.id = bi.task_id
      WHERE batch_id=${batchId} ORDER BY position`;
  const byStatus = async (batchId: string, status: string) =>
    (await items(batchId)).filter((x: any) => x.status === status).map((x: any) => x.n);
  const batchRow = async (id: string) => (await sql`SELECT * FROM batches WHERE id=${id}`)[0];
  const openInstances = async (batchId: string) =>
    (
      await sql`SELECT count(*)::int AS n FROM batch_items bi JOIN workflow_instances i ON i.id = bi.instance_id
        WHERE bi.batch_id=${batchId} AND i.status IN ('running','waiting')`
    )[0].n;
  const runOf = async (batchId: string, n: string) =>
    (
      await sql`SELECT r.id FROM batch_items bi JOIN tasks t ON t.id = bi.task_id
        JOIN workflow_instances i ON i.id = bi.instance_id JOIN runs r ON r.id = i.current_run_id
        WHERE bi.batch_id=${batchId} AND t.external_id=${n}`
    )[0].id as string;
  const event = (runId: string, type: string, data: object, sequence: number) =>
    service.ingest({
      id: randomUUID(),
      runId,
      sourceId: `test:${runId}`,
      sequence,
      type,
      data,
      at: new Date().toISOString(),
    });
  /** Ends the item's step run, moves its workflow on and advances the batch, as the worker does. */
  const finish = async (batchId: string, n: string, status = 'completed', reason?: string) => {
    const runId = await runOf(batchId, n);
    await event(runId, 'status', { status: 'running' }, 1);
    await event(runId, 'status', { status, ...(reason ? { reason } : {}) }, 2);
    await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${runId}`;
    await workflows.workflowTick();
    expect(await advance.batchesToAdvance(false)).toContain(batchId);
    await advance.advanceBatch(batchId);
  };
  const batchesToAdvanceAll = () => advance.batchesToAdvance(true);
  const inbox = (batchId: string) =>
    sql`SELECT * FROM approvals WHERE decision IS NULL AND request->>'batchId'=${batchId}`;

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    workflows = await import('../apps/api/src/workflows');
    service = await import('../apps/api/src/service');
    batches = await import('../apps/api/src/batches');
    advance = await import('../apps/api/src/batch-advance');
    sources = await import('../apps/api/src/task-sources');
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'batches',${'/test/' + projectId})`;
  });
  beforeEach(async () => {
    await sql`DELETE FROM settings WHERE key='killSwitch'`;
    // #106: these tests were written for an install that holds back `manual` and `gate`.
    await sql`INSERT INTO settings(key,value) VALUES('batchHoldLabels', ${sql.json(['manual', 'gate'])})
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
    role = 'Dev ' + randomUUID().slice(0, 6);
    for (const name of ['Ada', 'Quinn']) {
      const n = `${name} ${randomUUID().slice(0, 4)}`;
      await sql`INSERT INTO agents(name,role,runtime,permissions,max_concurrent_runs) VALUES(${n},${role},'claude',${sql.json(permissions)},8)`;
    }
  });
  afterAll(async () => {
    // A branch step blocks the 0058 down file, so a later file's migration round trip would fail.
    const branch = sql`SELECT id FROM workflow_steps WHERE target_kind='branch'
      AND workflow_id IN (SELECT id FROM workflows WHERE project_id=${projectId})`;
    await sql`DELETE FROM handoffs WHERE to_step_id IN (${branch})`;
    await sql`UPDATE workflow_instances SET current_step_id=NULL WHERE current_step_id IN (${branch})`;
    await sql`DELETE FROM workflow_steps WHERE id IN (${branch})`;
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('previews a milestone in dependency order, skipping a manual issue and others', async () => {
    const sourceId = await source([
      { n: 1 },
      { n: 2, body: 'Depends on #4' },
      { n: 3 },
      { n: 4 },
      { n: 5, labels: ['manual', 'bug'] },
      { n: 6, m: 8 },
    ]);
    const preview = await create(sourceId);
    expect(preview).toMatchObject({ status: 'draft', max_parallel: 2, parallelism: 2 });
    expect(preview.items.map((x: any) => [x.externalId, x.status, x.reason])).toEqual([
      ['1', 'pending', null],
      ['3', 'pending', null],
      ['4', 'pending', null],
      ['2', 'pending', null],
      ['5', 'skipped', 'excluded'],
    ]);
    expect(preview.counts).toEqual({ pending: 4, skipped: 1 });
    // A draft holds no task: a second preview of the same issues is allowed.
    await expect(create(sourceId)).resolves.toMatchObject({ status: 'draft' });
  });

  it('#227: starts higher priorities first, dependencies before all, and follows a later change', async () => {
    const sourceId = await source([
      { n: 1 },
      { n: 2, body: 'Depends on #4' },
      { n: 3 },
      { n: 4 },
      { n: 5 },
    ]);
    const rank = (n: number, priority: string) =>
      sql`UPDATE tasks SET priority=${priority} WHERE source_id=${sourceId} AND external_id=${String(n)}`;
    await rank(2, 'urgent');
    await rank(3, 'high');
    const { id, items: preview } = await create(sourceId, { maxParallel: 1 });
    expect(preview.map((x: any) => [x.externalId, x.priority])).toEqual([
      ['3', 'high'],
      ['1', 'none'],
      ['4', 'none'],
      ['2', 'urgent'],
      ['5', 'none'],
    ]);
    await batches.moveBatch(id, 'start');
    expect(await byStatus(id, 'running')).toEqual(['3']);
    await rank(4, 'medium');
    await finish(id, '3');
    expect(await byStatus(id, 'running')).toEqual(['4']);
    await finish(id, '4');
    expect(await byStatus(id, 'running')).toEqual(['2']);
    await batches.moveBatch(id, 'cancel');
  });

  it('takes hold labels from the setting unless the batch names its own (#106)', async () => {
    const sourceId = await source([
      { n: 1, labels: ['manual'] },
      { n: 2, labels: ['on-hold'] },
    ]);
    await sql`DELETE FROM settings WHERE key='batchHoldLabels'`;
    // A fresh install holds nothing back.
    const none = await create(sourceId);
    expect(none.exclude_labels).toEqual([]);
    expect(await byStatus(none.id, 'skipped')).toEqual([]);
    await batches.moveBatch(none.id, 'cancel');
    await sql`INSERT INTO settings(key,value) VALUES('batchHoldLabels', ${sql.json(['on-hold'])})`;
    const setting = await create(sourceId);
    expect(setting.exclude_labels).toEqual(['on-hold']);
    expect(await byStatus(setting.id, 'skipped')).toEqual(['2']);
    await batches.moveBatch(setting.id, 'cancel');
    const own = await create(sourceId, { excludeLabels: ['manual'] });
    expect(own.exclude_labels).toEqual(['manual']);
    expect(await byStatus(own.id, 'skipped')).toEqual(['1']);
    await batches.moveBatch(own.id, 'cancel');
  });

  it('keeps max_parallel, starts a dependent only after its dependency and ends done', async () => {
    const sourceId = await source([{ n: 1 }, { n: 2, body: 'Depends on #4' }, { n: 3 }, { n: 4 }]);
    const { id } = await create(sourceId, { start: true });
    expect(await byStatus(id, 'running')).toEqual(['1', '3']);
    expect(await openInstances(id)).toBe(2);
    await advance.advanceBatch(id); // nothing free: no third start
    expect(await openInstances(id)).toBe(2);

    await finish(id, '1');
    expect(await byStatus(id, 'done')).toEqual(['1']);
    expect(await byStatus(id, 'running')).toEqual(['3', '4']);
    await finish(id, '3');
    // #2 waits on #4, so the free slot stays empty.
    expect(await byStatus(id, 'running')).toEqual(['4']);
    expect(await byStatus(id, 'pending')).toEqual(['2']);
    await finish(id, '4');
    expect(await byStatus(id, 'running')).toEqual(['2']);
    await finish(id, '2');
    await advance.advanceBatch(id);
    expect(await batchRow(id)).toMatchObject({ status: 'done' });
    const events =
      await sql`SELECT type, data FROM events WHERE source_id LIKE ${'batch:' + id + ':%'} ORDER BY cursor`;
    expect(events.map((e: any) => e.type)).toEqual([
      'batch_started',
      'batch_item_started',
      'batch_item_started',
      'batch_item_started',
      'batch_item_started',
      'batch_done',
    ]);
    expect(events.at(-1).data).toMatchObject({ done: 4, escalated: 0, skipped: 0 });
  });

  it('pauses after two escalations; Resume continues, Cancel starts nothing new', async () => {
    const sourceId = await source([1, 2, 3, 4, 5, 6].map((n) => ({ n })));
    const { id } = await create(sourceId, { start: true });
    await finish(id, '1', 'failed');
    expect(await batchRow(id)).toMatchObject({ status: 'running', escalations: 1 });
    expect(await byStatus(id, 'running')).toEqual(['2', '3']);
    await finish(id, '2', 'failed');
    expect(await batchRow(id)).toMatchObject({ status: 'paused', pause_reason: 'escalations' });
    const [item] = await inbox(id);
    expect(item.request).toMatchObject({ kind: 'batch', reason: 'escalations' });
    expect(await inbox(id)).toHaveLength(1);

    await service.resolveApproval(item.id, 'allow');
    expect(await batchRow(id)).toMatchObject({ status: 'running', escalations: 0 });
    expect(await byStatus(id, 'running')).toEqual(['3', '4']);
    const [resolved] = await sql`SELECT data FROM events WHERE source_id=${'approval:' + item.id}`;
    expect(resolved.data).toMatchObject({ kind: 'batch', decision: 'allow' });

    await batches.moveBatch(id, 'cancel');
    await finish(id, '3');
    expect(await batchRow(id)).toMatchObject({ status: 'cancelled' });
    expect(await byStatus(id, 'done')).toEqual(['3']);
    expect(await byStatus(id, 'running')).toEqual(['4']);
    expect((await items(id)).filter((x: any) => x.reason === 'cancelled')).toHaveLength(2);
    await expect(batches.moveBatch(id, 'resume')).rejects.toThrow(/cancelled batch cannot resume/);
  });

  it('deletes only ended batches; their tasks stay', async () => {
    const sourceId = await source([1, 2].map((n) => ({ n })));
    const { id } = await create(sourceId, { start: true });
    await expect(batches.deleteBatch(id)).rejects.toThrow(/running batch cannot be deleted/);
    await batches.moveBatch(id, 'cancel');
    const taskIds = (await items(id)).map((x: any) => x.task_id);
    await batches.deleteBatch(id);
    expect(await sql`SELECT id FROM batches WHERE id=${id}`).toHaveLength(0);
    expect(await sql`SELECT id FROM tasks WHERE id = ANY(${taskIds})`).toHaveLength(2);
    await expect(batches.deleteBatch(id)).rejects.toThrow(/not found/);

    const open = await create(await source([3].map((n) => ({ n }))), { start: true });
    const ended = await create(await source([4].map((n) => ({ n }))), { start: true });
    await batches.moveBatch(ended.id, 'cancel');
    expect(await batches.deleteEndedBatches()).toBeGreaterThanOrEqual(1);
    expect(await sql`SELECT id FROM batches WHERE id=${ended.id}`).toHaveLength(0);
    expect(await batchRow(open.id)).toMatchObject({ status: 'running' });
    await batches.moveBatch(open.id, 'cancel');
  });

  it('pauses at once when a run of the batch hits its budget', async () => {
    const sourceId = await source([1, 2, 3].map((n) => ({ n })));
    const { id } = await create(sourceId, { start: true, maxEscalations: 5 });
    await finish(id, '1', 'cancelled', 'budget');
    expect(await batchRow(id)).toMatchObject({ status: 'paused', pause_reason: 'budget' });
    expect((await inbox(id))[0].request).toMatchObject({ reason: 'budget' });
    expect(await byStatus(id, 'escalated')).toEqual(['1']);
    await service.resolveApproval((await inbox(id))[0].id, 'deny');
    expect(await batchRow(id)).toMatchObject({ status: 'cancelled' });
  });

  it('pauses on the kill switch and continues after it is released', async () => {
    const killSwitch = await import('../apps/api/src/kill-switch');
    const sourceId = await source([1, 2, 3].map((n) => ({ n })));
    const { id } = await create(sourceId, { start: true });
    await killSwitch.applyKillSwitch({ scope: 'all', action: 'stop' });
    await advance.advanceBatch(id);
    expect(await batchRow(id)).toMatchObject({ status: 'paused', pause_reason: 'kill_switch' });
    expect(await inbox(id)).toHaveLength(1);
    // Resume while the switch still holds pauses again, with no second inbox item.
    await batches.moveBatch(id, 'resume');
    expect(await batchRow(id)).toMatchObject({ status: 'paused', pause_reason: 'kill_switch' });
    expect(await inbox(id)).toHaveLength(1);

    await killSwitch.applyKillSwitch({ scope: 'all', action: 'resume' });
    // The stopped runs end their instances; their items are skipped and #3 starts.
    await sql`UPDATE runs SET updated_at=now() - interval '11 seconds'
      WHERE id IN (SELECT i.current_run_id FROM batch_items bi JOIN workflow_instances i ON i.id = bi.instance_id WHERE bi.batch_id=${id})`;
    await workflows.workflowTick();
    await batches.moveBatch(id, 'resume');
    expect(await batchRow(id)).toMatchObject({ status: 'running' });
    expect(await byStatus(id, 'skipped')).toEqual(['1', '2']);
    expect(await byStatus(id, 'running')).toEqual(['3']);
  });

  it('never starts an item twice under concurrent advances', async () => {
    const sourceId = await source([1, 2, 3, 4].map((n) => ({ n })));
    const { id } = await create(sourceId);
    await sql`UPDATE batches SET status='running' WHERE id=${id}`;
    await Promise.all([1, 2, 3].map(() => advance.advanceBatch(id)));
    expect(await byStatus(id, 'running')).toEqual(['1', '2']);
    const [{ n }] =
      await sql`SELECT count(*)::int AS n FROM workflow_instances WHERE task_id IN (SELECT task_id FROM batch_items WHERE batch_id=${id})`;
    expect(n).toBe(2);
  });

  it('refuses a dependency cycle and lists it; refuses a disabled workflow', async () => {
    const sourceId = await source([{ n: 1 }, { n: 2 }]);
    const tasks = await sql`SELECT id FROM tasks WHERE source_id=${sourceId} ORDER BY external_id`;
    // The sync never stores a cycle; written directly to prove the batch checks anyway.
    await sql`INSERT INTO task_dependencies VALUES(${tasks[0].id},${tasks[1].id},'#2'),(${tasks[1].id},${tasks[0].id},'#1')`;
    await expect(create(sourceId)).rejects.toThrow(
      /Dependency cycle: Issue \d → Issue \d → Issue \d/,
    );
    const workflowId = await workflow();
    await sql`UPDATE workflows SET enabled=false WHERE id=${workflowId}`;
    await expect(
      batches.createBatch({ sourceId, projectId, workflowId, filter: {} }),
    ).rejects.toThrow(/Enable the workflow/);
  });

  it('skips a task another open batch holds', async () => {
    const sourceId = await source([{ n: 1 }, { n: 2 }]);
    const first = await create(sourceId, { filter: { numbers: [1] }, start: true });
    expect(first.items.map((x: any) => x.externalId)).toEqual(['1']);
    const second = await create(sourceId);
    expect(second.items.map((x: any) => [x.externalId, x.status, x.reason])).toEqual([
      ['2', 'pending', null],
      ['1', 'skipped', 'in_batch'],
    ]);
  });

  describe('rolling batches (#65)', () => {
    it('stays running when empty and starts issues imported later, in order', async () => {
      const sourceId = await source([{ n: 1 }]);
      const { id } = await create(sourceId, { start: true, rolling: true, maxParallel: 1 });
      expect(await batchRow(id)).toMatchObject({ status: 'running', rolling: true });
      expect(await byStatus(id, 'running')).toEqual(['1']);
      await finish(id, '1');
      await advance.advanceBatch(id);
      expect(await batchRow(id)).toMatchObject({ status: 'running' });
      expect(await batchesToAdvanceAll()).toContain(id);

      // Two new issues (one depends on the other) and a manual one arrive with the next sync.
      await feed(sourceId, [
        { n: 1 },
        { n: 3, body: 'Depends on #4' },
        { n: 4 },
        { n: 5, labels: ['manual'] },
        { n: 6, m: 8 },
      ]);
      await advance.advanceBatch(id);
      expect(await byStatus(id, 'running')).toEqual(['4']);
      expect(await byStatus(id, 'pending')).toEqual(['3']);
      expect((await items(id)).map((x: any) => x.n)).toEqual(['1', '4', '3']);
      await finish(id, '4');
      expect(await byStatus(id, 'running')).toEqual(['3']);
      await finish(id, '3');
      await advance.advanceBatch(id);
      expect(await batchRow(id)).toMatchObject({ status: 'running' });
      expect(await byStatus(id, 'done')).toEqual(['1', '4', '3']);
    });

    it('may start empty; a label removed later lets a skipped issue join; Cancel ends it', async () => {
      const sourceId = await source([{ n: 1, labels: ['manual'] }]);
      const { id } = await create(sourceId, { start: true, rolling: true });
      expect(await byStatus(id, 'skipped')).toEqual(['1']);
      await advance.advanceBatch(id);
      expect(await batchRow(id)).toMatchObject({ status: 'running' });

      await feed(sourceId, [{ n: 1 }]);
      await advance.advanceBatch(id);
      expect(await byStatus(id, 'running')).toEqual(['1']);
      expect(await items(id)).toHaveLength(1);

      await batches.moveBatch(id, 'cancel');
      await feed(sourceId, [{ n: 1 }, { n: 2 }]);
      await advance.advanceBatch(id);
      expect(await items(id)).toHaveLength(1);
    });

    it('a paused rolling batch takes nothing new until Resume', async () => {
      const sourceId = await source([{ n: 1 }]);
      const { id } = await create(sourceId, { start: true, rolling: true });
      await batches.moveBatch(id, 'pause');
      await feed(sourceId, [{ n: 1 }, { n: 2 }]);
      await advance.advanceBatch(id);
      expect(await byStatus(id, 'pending')).toEqual([]);
      await batches.moveBatch(id, 'resume');
      expect(await byStatus(id, 'running')).toEqual(['1', '2']);
    });

    it('a non-rolling batch still refuses an empty selection', async () => {
      const sourceId = await source([{ n: 1, labels: ['manual'] }]);
      await expect(create(sourceId)).rejects.toThrow(/No open task/);
    });
  });

  describe('local task labels (#70)', () => {
    const LOCAL = '00000000-0000-0000-0000-000000000001';
    let taskApi: any;
    beforeAll(async () => {
      taskApi = await import('../apps/api/src/tasks');
    });

    it('stores labels on a local task and edits them', async () => {
      const { db } = await import('../apps/api/src/db');
      const task = await taskApi.createTask(db, {
        title: 'Local ' + randomUUID(),
        labels: [' ready ', 'Ready', 'needs-scoping'],
      });
      expect(task.labels).toEqual(['ready', 'needs-scoping']);
      expect((await sources.patchTask(task.id, { labels: ['done-later'] })).labels).toEqual([
        'done-later',
      ]);
      // A patch without labels keeps them.
      expect((await sources.patchTask(task.id, { status: 'in_progress' })).labels).toEqual([
        'done-later',
      ]);
    });

    it('a rolling batch over the local source takes a task once it gets the label, through a branch step', async () => {
      const { db } = await import('../apps/api/src/db');
      const label = 'ready-' + randomUUID().slice(0, 6);
      const [w] =
        await sql`INSERT INTO workflows(name,project_id,enabled) VALUES(${'Local ' + randomUUID()},${projectId},true) RETURNING id`;
      const steps = [
        [
          'Triage',
          'branch',
          '',
          { on_label: { label: 'needs-scoping', yes: { step: 'Scope' }, no: { step: 'Develop' } } },
        ],
        ['Scope', 'role', role, { on_complete: { step: 'Develop' } }],
        ['Develop', 'role', role, { on_complete: { end: true } }],
      ] as const;
      for (const [i, [name, kind, target, transition]] of steps.entries())
        await sql`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition) VALUES(${w.id},${i},${name},${kind},${target},${kind === 'branch' ? '' : 'Do it'},${sql.json(transition)})`;
      const task = await taskApi.createTask(db, { title: 'Scope me ' + label });
      const batch = await batches.createBatch({
        sourceId: LOCAL,
        projectId,
        workflowId: w.id,
        filter: { labels: [label] },
        rolling: true,
        start: true,
      });
      expect(await byStatus(batch.id, 'running')).toEqual([]);
      await sources.patchTask(task.id, { labels: [label, 'needs-scoping'] });
      await advance.advanceBatch(batch.id);
      const [item] = await items(batch.id);
      expect(item).toMatchObject({ task_id: task.id, status: 'running' });
      const [inst] =
        await sql`SELECT s.name FROM workflow_instances i JOIN workflow_steps s ON s.id = i.current_step_id WHERE i.id=${item.instance_id}`;
      expect(inst.name).toBe('Scope');
      await batches.moveBatch(batch.id, 'cancel');
    });
  });
  describe('board tasks for every source (#93)', () => {
    let taskApi: any;
    beforeAll(async () => {
      taskApi = await import('../apps/api/src/tasks');
    });
    const tracked = async (sourceId: string, n: number) =>
      (await sql`SELECT * FROM tasks WHERE source_id=${sourceId} AND external_id=${String(n)}`)[0];

    it('edits a tracker task on the board; a sync keeps the edits and updates the rest', async () => {
      const sourceId = await source([{ n: 1, labels: ['bug'], body: 'v1' }]);
      const task = await tracked(sourceId, 1);
      expect(task.synced).toEqual({ title: 'Issue 1', description: 'v1', labels: ['bug'] });
      await sources.patchTask(task.id, { title: 'Board title', labels: ['bug', 'manual'] });

      await feed(sourceId, [{ n: 1, labels: ['bug', 'p1'], body: 'v2' }]);
      const after = await tracked(sourceId, 1);
      expect(after).toMatchObject({
        title: 'Board title',
        labels: ['bug', 'manual'],
        description: 'v2',
      });
      expect(after.synced).toEqual({ title: 'Issue 1', description: 'v2', labels: ['bug', 'p1'] });

      // "Use tracker version": back to the tracker's value, which then follows the tracker again.
      await sources.patchTask(task.id, { title: after.synced.title });
      await feed(sourceId, [{ n: 1, labels: ['bug', 'p1'], body: 'v2' }]);
      expect((await tracked(sourceId, 1)).title).toBe('Issue 1');
    });

    it('an all-tasks batch mixes local and tracker tasks and skips a label added on the board', async () => {
      const { db } = await import('../apps/api/src/db');
      const label = 'all-' + randomUUID().slice(0, 6);
      const sourceId = await source([
        { n: 1, labels: [label] },
        { n: 2, labels: [label] },
      ]);
      const local = await taskApi.createTask(db, { title: 'Local ' + label, labels: [label] });
      await sources.patchTask((await tracked(sourceId, 2)).id, { labels: [label, 'manual'] });
      const batch = await batches.createBatch({
        projectId,
        workflowId: await workflow(),
        filter: { labels: [label] },
      });
      expect(batch.source_id).toBeNull();
      const rows = await items(batch.id);
      expect(rows.filter((x: any) => x.status === 'pending').map((x: any) => x.task_id)).toEqual(
        expect.arrayContaining([local.id, (await tracked(sourceId, 1)).id]),
      );
      expect(await byStatus(batch.id, 'pending')).toHaveLength(2);
      expect(await byStatus(batch.id, 'skipped')).toEqual(['2']);
      await batches.moveBatch(batch.id, 'cancel');
    });

    it('stops after maxTasks: a fixed batch takes N, a rolling one ends once its N are done', async () => {
      const sourceId = await source([{ n: 1 }, { n: 2 }, { n: 3 }]);
      const fixed = await create(sourceId, { maxTasks: 2 });
      expect(await byStatus(fixed.id, 'pending')).toEqual(['1', '2']);
      await batches.moveBatch(fixed.id, 'cancel');

      const { id } = await create(sourceId, {
        start: true,
        rolling: true,
        maxParallel: 1,
        maxTasks: 2,
      });
      expect(await batchRow(id)).toMatchObject({ max_tasks: 2 });
      expect(await byStatus(id, 'running')).toEqual(['1']);
      await finish(id, '1');
      expect(await byStatus(id, 'running')).toEqual(['2']);
      await feed(sourceId, [{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }]);
      await finish(id, '2');
      await advance.advanceBatch(id);
      expect((await items(id)).map((x: any) => x.n)).toEqual(['1', '2']);
      expect(await batchRow(id)).toMatchObject({ status: 'done' });
    });
  });

  describe('goal batches (#154)', () => {
    let goals: any;
    beforeAll(async () => {
      goals = await import('../apps/api/src/goals');
    });
    /** A goal whose tasks are the source's issues `linked`. */
    const goalOf = async (sourceId: string, linked: number[]) => {
      const goal = await goals.createGoal({ title: 'Goal ' + randomUUID(), projectId });
      for (const n of linked) await link(sourceId, n, goal.id);
      return goal.id as string;
    };
    const link = async (sourceId: string, n: number, goalId: string) => {
      const [t] =
        await sql`SELECT id FROM tasks WHERE source_id=${sourceId} AND external_id=${String(n)}`;
      await sources.patchTask(t.id, { goalId });
    };
    const run = async (goalId: string, extra: object = {}) =>
      batches.createBatch({
        projectId,
        workflowId: await workflow(),
        filter: { goalId },
        ...extra,
      });
    const goalRow = async (id: string) => (await sql`SELECT * FROM goals WHERE id=${id}`)[0];

    it('takes only the goal, in dependency order; a task linked later joins; all done closes the goal', async () => {
      const sourceId = await source([
        { n: 1, body: 'Depends on #2' },
        { n: 2 },
        { n: 3 },
        { n: 4 },
      ]);
      const goalId = await goalOf(sourceId, [1, 2]);
      const { id } = await run(goalId, { maxParallel: 1 });
      expect(await byStatus(id, 'pending')).toEqual(['2', '1']);
      await batches.moveBatch(id, 'start');
      expect(await byStatus(id, 'running')).toEqual(['2']);
      await link(sourceId, 3, goalId);
      await finish(id, '2');
      await finish(id, '1');
      expect((await goalRow(goalId)).status).toBe('active');
      expect(await byStatus(id, 'running')).toEqual(['3']);
      await finish(id, '3');
      expect((await items(id)).map((x: any) => x.n)).toEqual(['2', '1', '3']);
      expect(await batchRow(id)).toMatchObject({ status: 'done' });
      expect((await goalRow(goalId)).status).toBe('done');
      await expect(run(goalId)).rejects.toThrow('Only an active goal can run');
    });

    it('stays active when a task escalated or was held back', async () => {
      const sourceId = await source([{ n: 1 }, { n: 2 }, { n: 3, labels: ['manual'] }]);
      const failed = await goalOf(sourceId, [1]);
      const a = await run(failed, { start: true });
      await finish(a.id, '1', 'failed');
      expect(await batchRow(a.id)).toMatchObject({ status: 'done' });
      expect((await goalRow(failed)).status).toBe('active');

      const held = await goalOf(sourceId, [2, 3]);
      const b = await run(held, { start: true });
      await finish(b.id, '2');
      expect(await batchRow(b.id)).toMatchObject({ status: 'done' });
      expect((await goalRow(held)).status).toBe('active');
    });

    it('runs only in the goal’s project; a goal without one gets it at the start', async () => {
      const sourceId = await source([{ n: 1 }]);
      const goalId = await goalOf(sourceId, [1]);
      const other = randomUUID();
      await sql`INSERT INTO projects(id,name,path) VALUES(${other},'other',${'/test/' + other})`;
      await sql`UPDATE goals SET project_id=${other} WHERE id=${goalId}`;
      await expect(run(goalId)).rejects.toThrow('belongs to another project');

      await sql`UPDATE goals SET project_id=NULL WHERE id=${goalId}`;
      const { id } = await run(goalId);
      expect((await goalRow(goalId)).project_id).toBeNull();
      await batches.moveBatch(id, 'start');
      expect((await goalRow(goalId)).project_id).toBe(projectId);
      await expect(goals.updateGoal(goalId, { projectId: other })).rejects.toThrow(
        'A batch is running this goal',
      );
      await batches.moveBatch(id, 'cancel');
    });

    describe('with one agent (#222)', () => {
      const agent = async () => {
        const [a] = await sql`SELECT id FROM agents WHERE role=${role} LIMIT 1`;
        return a.id as string;
      };
      const alone = (goalId: string, agentId: string, extra: object = {}) =>
        batches.createBatch({ projectId, agentId, filter: { goalId }, maxParallel: 1, ...extra });
      const made = (agentId: string) =>
        sql`SELECT * FROM workflows WHERE project_id=${projectId} AND single_agent_id=${agentId}`;
      const task = async (sourceId: string, n: number) =>
        (
          await sql`SELECT * FROM tasks WHERE source_id=${sourceId} AND external_id=${String(n)}`
        )[0];

      it('makes one workflow, uses it again, and turns it back on', async () => {
        const sourceId = await source([{ n: 1 }, { n: 2 }]);
        const agentId = await agent();
        const first = await alone(await goalOf(sourceId, [1]), agentId);
        const [workflow] = await made(agentId);
        expect(await batchRow(first.id)).toMatchObject({ workflow_id: workflow.id });
        await sql`UPDATE workflows SET enabled=false, archived_at=now() WHERE id=${workflow.id}`;
        const second = await alone(await goalOf(sourceId, [2]), agentId);
        expect(await batchRow(second.id)).toMatchObject({ workflow_id: workflow.id });
        expect(await made(agentId)).toMatchObject([
          { id: workflow.id, enabled: true, archived_at: null },
        ]);
      });

      it('ends each task in review; a dependent task waits for the person', async () => {
        const sourceId = await source([{ n: 1 }, { n: 2, body: 'Depends on #1' }]);
        const goalId = await goalOf(sourceId, [1, 2]);
        const agentId = await agent();
        const { id } = await alone(goalId, agentId, { start: true });
        await finish(id, '1');
        expect(await task(sourceId, 1)).toMatchObject({ status: 'review' });
        expect(await batchRow(id)).toMatchObject({ status: 'running', pause_reason: null });
        expect(await byStatus(id, 'pending')).toEqual(['2']);

        await sources.patchTask((await task(sourceId, 1)).id, { status: 'done' });
        await advance.advanceBatch(id);
        expect(await byStatus(id, 'running')).toEqual(['2']);
        await finish(id, '2');
        expect(await task(sourceId, 2)).toMatchObject({ status: 'review' });
        expect(await batchRow(id)).toMatchObject({ status: 'done' });
        expect((await goalRow(goalId)).status).toBe('active');
        await expect(alone(goalId, agentId)).rejects.toThrow('waiting for review');
      });

      it('becomes an ordinary workflow once a person edits it', async () => {
        const agentId = await agent();
        await alone(await goalOf(await source([{ n: 1 }]), [1]), agentId);
        const [{ id }] = await made(agentId);
        const routes = await import('../apps/api/src/workflow-routes');
        const { workflowSchema } = await import('../packages/shared/src/index');
        const row = await routes.getWorkflow(id);
        await routes.updateWorkflow(id, workflowSchema.strip().parse(row));
        expect(await made(agentId)).toHaveLength(0);
        await alone(await goalOf(await source([{ n: 1 }]), [1]), agentId);
        expect(await made(agentId)).toHaveLength(1);
      });

      it('refuses an archived agent, and both or neither of workflow and agent', async () => {
        const goalId = await goalOf(await source([{ n: 1 }]), [1]);
        const agentId = await agent();
        await expect(run(goalId, { agentId })).rejects.toThrow('Choose a workflow or an agent');
        await expect(run(goalId, { workflowId: undefined })).rejects.toThrow(
          'Choose a workflow or an agent',
        );
        await sql`UPDATE agents SET archived_at=now() WHERE id=${agentId}`;
        await expect(alone(goalId, agentId)).rejects.toThrow('Agent not found');
        expect(await made(agentId)).toHaveLength(0);
      });
    });

    it('refuses rolling, a missing goal and a goal with nothing to run', async () => {
      const goalId = await goalOf(await source([{ n: 1 }]), [1]);
      await expect(run(goalId, { rolling: true })).rejects.toThrow('turn rolling off');
      await expect(run(randomUUID())).rejects.toThrow('Goal not found');
      await expect(run(await goalOf(await source([]), []))).rejects.toThrow(
        'No task of this goal can run',
      );
    });
  });
});
