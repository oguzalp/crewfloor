import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
// Integration tests are opt-in and require an isolated database ending in _test.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('run archive (#286)', () => {
  let sql: any, archive: typeof import('../apps/api/src/run-archive');
  let projectId: string;
  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    const { migrate } = await import('../apps/api/src/migrate');
    await migrate();
    archive = await import('../apps/api/src/run-archive');
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'archive',${'/test/' + projectId})`;
  });
  afterAll(async () => {
    await (await import('../apps/api/src/db')).closeDatabase();
  });
  const run = async (status: string) =>
    (
      await sql`INSERT INTO runs(project_id,provider,prompt,input,status)
        VALUES(${projectId},'claude','fixture',${sql.json({ projectId })},${status}) RETURNING id`
    )[0].id as string;
  const archivedAt = async (id: string) =>
    (await sql`SELECT archived_at FROM runs WHERE id=${id}`)[0].archived_at;

  it('archives and restores a finished run, refuses an active or unknown one', async () => {
    const done = await run('completed');
    await archive.setRunArchived(done, true);
    expect(await archivedAt(done)).not.toBeNull();
    await archive.setRunArchived(done, false);
    expect(await archivedAt(done)).toBeNull();
    const active = await run('running');
    await expect(archive.setRunArchived(active, true)).rejects.toThrow(/finished/);
    await expect(archive.setRunArchived(randomUUID(), true)).rejects.toThrow(/not found/);
  });

  it('archives every finished run of a project and leaves active ones', async () => {
    const [failed, cancelled, queued] = [
      await run('failed'),
      await run('cancelled'),
      await run('queued'),
    ];
    expect(await archive.archiveFinishedRuns(projectId)).toBeGreaterThanOrEqual(2);
    expect(await archivedAt(failed)).not.toBeNull();
    expect(await archivedAt(cancelled)).not.toBeNull();
    expect(await archivedAt(queued)).toBeNull();
  });

  it('archives the picked runs that are finished; usage and budgets stay (#223)', async () => {
    const [done, active, other] = [
      await run('completed'),
      await run('running'),
      await run('failed'),
    ];
    await sql`INSERT INTO run_usage(run_id,source,model,input_tokens,output_tokens,reported,billing,cost_usd,event_id,event_sequence)
      VALUES(${done},'archive','test-model',1,1,'{}','api',1.5,${randomUUID()},1)`;
    const [budget] =
      await sql`INSERT INTO budgets(scope,scope_id,period,limit_usd) VALUES('project',${projectId},'month',10) RETURNING id`;
    await sql`INSERT INTO budget_reservations(budget_id,run_id,period_start,cap_usd,amount_usd,state)
      VALUES(${budget.id},${done},now(),2,1.5,'settled')`;
    const money = () => sql`SELECT
      (SELECT sum(cost_usd)::text FROM run_usage WHERE run_id=${done}) AS spent,
      (SELECT sum(amount_usd)::text FROM budget_reservations WHERE run_id=${done}) AS reserved`;
    const before = await money();
    expect(await archive.archiveRuns({ ids: [done, active, randomUUID()] })).toBe(1);
    expect(await money()).toEqual(before);
    expect(await archivedAt(done)).not.toBeNull();
    expect(await archivedAt(active)).toBeNull();
    expect(await archivedAt(other)).toBeNull();
    expect(await archive.archiveRuns({ ids: [done] })).toBe(0);
    await expect(archive.archiveRuns({ ids: [] })).rejects.toThrow();
  });

  it('pages runs past the snapshot, per project and archived or not', async () => {
    const pid = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${pid},'paged',${'/test/' + pid})`;
    const ids: string[] = [];
    for (let i = 0; i < 5; i++)
      ids.push(
        (
          await sql`INSERT INTO runs(project_id,provider,prompt,input,status,created_at)
            VALUES(${pid},'claude','p',${sql.json({ projectId: pid })},'completed',
              ${new Date(Date.UTC(2026, 0, 1, 0, i))}) RETURNING id`
        )[0].id,
      );
    await archive.setRunArchived(ids[0], true);
    const first = await archive.runsPage({ projectId: pid, limit: '2' });
    expect(first.runs.map((r: any) => r.id)).toEqual([ids[4], ids[3]]);
    const second = await archive.runsPage({ projectId: pid, limit: '2', cursor: first.nextCursor });
    expect(second.runs.map((r: any) => r.id)).toEqual([ids[2], ids[1]]);
    expect(second.nextCursor).toBeNull();
    const archived = await archive.runsPage({ projectId: pid, archived: 'true' });
    expect(archived.runs.map((r: any) => r.id)).toEqual([ids[0]]);
    await expect(archive.runsPage({ cursor: randomUUID() })).rejects.toThrow(/Cursor/);
  });

  it('archives a project once idle, refuses launches into it, and deletes only an unused one', async () => {
    const projects = await import('../apps/api/src/project-archive');
    const { enqueueRun } = await import('../apps/api/src/service');
    const id = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${id},'to archive',${'/test/' + id})`;
    const [wf] = await sql`INSERT INTO workflows(name,project_id,enabled)
      VALUES(${'wf ' + id.slice(0, 8)},${id},true) RETURNING id`;
    // The shape scheduleSchema stores: the project sits in data.launch (#49).
    const launch = { projectId: id, provider: 'claude', prompt: 'x' };
    const [sched] = await sql`INSERT INTO schedules(name,data,next_at)
      VALUES('nightly',${sql.json({ name: 'nightly', kind: 'cron', launch })},now()) RETURNING id`;
    const [active] = await sql`INSERT INTO runs(project_id,provider,prompt,input,status)
      VALUES(${id},'claude','fixture',${sql.json({ projectId: id })},'running') RETURNING id`;

    await expect(projects.setProjectArchived(id, true)).rejects.toThrow(/still active/);
    await sql`UPDATE runs SET status='completed' WHERE id=${active.id}`;
    await projects.setProjectArchived(id, true);
    const [row] = await sql`SELECT archived_at FROM projects WHERE id=${id}`;
    expect(row.archived_at).not.toBeNull();
    expect((await sql`SELECT enabled FROM workflows WHERE id=${wf.id}`)[0].enabled).toBe(false);
    expect(
      (await sql`SELECT enabled, disabled_reason FROM schedules WHERE id=${sched.id}`)[0],
    ).toEqual({
      enabled: false,
      disabled_reason: 'Its project was archived',
    });
    await expect(
      enqueueRun({ projectId: id, provider: 'claude', prompt: 'hello' }),
    ).rejects.toThrow(/archived/);
    await expect(projects.deleteProject(id)).rejects.toThrow(/history/);

    await projects.setProjectArchived(id, false);
    expect((await sql`SELECT archived_at FROM projects WHERE id=${id}`)[0].archived_at).toBeNull();
    // Restore leaves workflows and schedules off.
    expect((await sql`SELECT enabled FROM workflows WHERE id=${wf.id}`)[0].enabled).toBe(false);

    // A project whose only history is a schedule is archived, not deleted (#49).
    const scheduled = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${scheduled},'scheduled',${'/test/' + scheduled})`;
    await sql`INSERT INTO schedules(name,data,next_at) VALUES('weekly',
      ${sql.json({ name: 'weekly', kind: 'cron', launch: { ...launch, projectId: scheduled } })},now())`;
    await expect(projects.deleteProject(scheduled)).rejects.toThrow(/history/);

    const unused = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${unused},'unused',${'/test/' + unused})`;
    await projects.deleteProject(unused);
    expect(await sql`SELECT id FROM projects WHERE id=${unused}`).toHaveLength(0);
    await expect(projects.deleteProject(unused)).rejects.toThrow(/not found/);
  });

  it('archives tasks off the board, archives done ones in bulk, deletes only unused local ones', async () => {
    const tasks = await import('../apps/api/src/task-archive');
    const newTask = async (status = 'new') =>
      (
        await sql`INSERT INTO tasks(title,status) VALUES(${'t ' + randomUUID().slice(0, 8)},${status}) RETURNING id`
      )[0].id as string;
    const archivedAt = async (id: string) =>
      (await sql`SELECT archived_at FROM tasks WHERE id=${id}`)[0].archived_at;

    const busy = await newTask();
    const [r] = await sql`INSERT INTO runs(project_id,task_id,provider,prompt,input,status)
      VALUES(${projectId},${busy},'claude','x',${sql.json({ projectId })},'running') RETURNING id`;
    await expect(tasks.setTaskArchived(busy, true)).rejects.toThrow(/still working/);
    await sql`UPDATE runs SET status='completed' WHERE id=${r.id}`;
    await tasks.setTaskArchived(busy, true);
    expect(await archivedAt(busy)).not.toBeNull();
    await expect(tasks.deleteTask(busy)).rejects.toThrow(/archive it instead/);
    await tasks.setTaskArchived(busy, false);
    expect(await archivedAt(busy)).toBeNull();

    const done = await newTask('done');
    const open = await newTask('in_progress');
    expect(await tasks.archiveDoneTasks()).toBeGreaterThanOrEqual(1);
    expect(await archivedAt(done)).not.toBeNull();
    expect(await archivedAt(open)).toBeNull();

    const unused = await newTask();
    await tasks.deleteTask(unused);
    expect(await sql`SELECT id FROM tasks WHERE id=${unused}`).toHaveLength(0);
    await expect(tasks.setTaskArchived(unused, true)).rejects.toThrow(/not found/);
  });

  it("archives a project's done tasks and leaves the ones in other projects' goals", async () => {
    const tasks = await import('../apps/api/src/task-archive');
    const otherId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${otherId},'other',${'/test/' + otherId})`;
    const doneIn = async (project: string | null) => {
      const [goal] = await sql`INSERT INTO goals(title,project_id)
        VALUES('archive goal',${project}) RETURNING id`;
      const [task] = await sql`INSERT INTO tasks(title,status,goal_id)
        VALUES('done in goal','done',${goal.id}) RETURNING id`;
      return task.id as string;
    };
    const [mine, unassigned, other] = [
      await doneIn(projectId),
      await doneIn(null),
      await doneIn(otherId),
    ];
    await tasks.archiveDoneTasks(undefined, projectId);
    const rows = await sql`SELECT id FROM tasks
      WHERE id IN ${sql([mine, unassigned, other])} AND archived_at IS NOT NULL`;
    expect(rows.map((r: { id: string }) => r.id).sort()).toEqual([mine, unassigned].sort());
  });

  it("lists and replaces a local task's dependencies, refusing a cycle", async () => {
    const deps = await import('../apps/api/src/task-dependencies');
    const make = async (title: string) =>
      (
        await sql`INSERT INTO tasks(title) VALUES(${title + randomUUID().slice(0, 6)}) RETURNING id`
      )[0].id as string;
    const [a, b] = [await make('A '), await make('B ')];
    expect(await deps.listDependencies(a)).toEqual([]);
    await deps.putDependencies(a, { refs: [b] });
    expect(await deps.listDependencies(a)).toEqual([
      expect.objectContaining({ taskId: b, status: 'new' }),
    ]);
    await expect(deps.putDependencies(b, { refs: [a] })).rejects.toThrow(/cycle/);
    await deps.putDependencies(a, { refs: [] });
    expect(await deps.listDependencies(a)).toEqual([]);
    await expect(deps.listDependencies(randomUUID())).rejects.toThrow(/not found/);
  });
});
