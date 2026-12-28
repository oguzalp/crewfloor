import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
// Opt-in like the other integration tests: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('Messages that wait for a run on PostgreSQL (#224)', () => {
  let sql: any, service: any, queued: any, workflows: any, chat: any;
  let projectId: string, agentId: string, sourceId: string;
  const role = 'queue-' + randomUUID().slice(0, 8);
  const permissions = {
    read: 'allow',
    write: 'allow',
    bash: 'ask',
    push: 'deny',
    merge: 'deny',
    external: 'ask',
  };

  const launch = async (extra: object = {}) =>
    (await service.enqueueRun({ projectId, agentId, prompt: 'Do it', ...extra })).id as string;
  const say = (runId: string, prompt: string) => queued.queueMessage(runId, { prompt });
  const waiting = async (runId: string) =>
    (await sql`SELECT * FROM queued_messages WHERE run_id=${runId}`)[0];
  const row = async (id: string) => (await sql`SELECT * FROM runs WHERE id=${id}`)[0];
  let sequence = 0;
  const event = (runId: string, type: string, data: object) =>
    service.ingest({
      id: randomUUID(),
      runId,
      sourceId: `queue:${runId}`,
      sequence: sequence++,
      type,
      data,
      at: new Date().toISOString(),
    });
  /** Ends the run as its runner would, then ages it past the 10 s the folder needs. */
  const finish = async (runId: string, status = 'completed') => {
    await event(runId, 'status', { status: 'running', worktree: '/wt/' + runId });
    await event(runId, 'session', {
      provider: 'claude',
      root: true,
      nativeId: 'session-' + runId,
      title: 'Queue',
    });
    await event(runId, 'message', { text: 'Done.' });
    await event(runId, 'status', { status });
    await sql`UPDATE runs SET updated_at=now() - interval '11 seconds' WHERE id=${runId}`;
  };
  /** The runs that followed a run in its session. */
  const followers = (runId: string) =>
    sql`SELECT id, prompt, worktree, input FROM runs WHERE input->>'sessionId'=${'session-' + runId}`;

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    service = await import('../apps/api/src/service');
    workflows = await import('../apps/api/src/workflows');
    queued = await import('../apps/api/src/queued-messages');
    chat = await import('../apps/api/src/conversations');
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'queue',${'/test/' + projectId})`;
    [{ id: agentId }] =
      await sql`INSERT INTO agents(name,role,runtime,model,permissions,max_concurrent_runs)
        VALUES(${role},${role},'claude','',${sql.json(permissions)},8) RETURNING id`;
    [{ id: sourceId }] =
      await sql`INSERT INTO task_sources(kind,name,config) VALUES('local',${role},'{}') RETURNING id`;
  });
  afterAll(async () => {
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('sends one follow-up after the run completes, with the last wording', async () => {
    const run = await launch();
    const first = await say(run, 'Old wording');
    const edited = await say(run, 'Also add a test');
    expect(edited.id).toBe(first.id);
    await queued.queuedMessageTick();
    expect(await waiting(run)).toBeTruthy();

    await finish(run);
    await Promise.all([queued.queuedMessageTick(), queued.queuedMessageTick()]);
    await queued.queuedMessageTick();
    const next = await followers(run);
    expect(next).toHaveLength(1);
    expect(next[0]).toMatchObject({ id: first.id, prompt: 'Also add a test' });
    expect(next[0].input.worktree).toBe('/wt/' + run);
    expect(await waiting(run)).toBeUndefined();
  });

  it('waits until the runner let go of the folder', async () => {
    const run = await launch();
    await say(run, 'Soon');
    await finish(run);
    await sql`UPDATE runs SET updated_at=now() WHERE id=${run}`;
    await queued.queuedMessageTick();
    expect(await followers(run)).toHaveLength(0);
    expect(await waiting(run)).toBeTruthy();
  });

  it('does not repeat a message whose run started before a restart', async () => {
    const run = await launch();
    const m = await say(run, 'Once');
    await finish(run);
    await queued.queuedMessageTick();
    // The API stopped after the run was made and before the message was cleared.
    await sql`INSERT INTO queued_messages(run_id,id,prompt) VALUES(${run},${m.id},'Once')`;
    await queued.queuedMessageTick();
    expect(await followers(run)).toHaveLength(1);
    expect(await waiting(run)).toBeUndefined();
  });

  it('removes a message, and refuses one for a run that ended', async () => {
    const run = await launch();
    await say(run, 'Never mind');
    await queued.removeMessage(run);
    await expect(queued.removeMessage(run)).rejects.toThrow('already sent or removed');
    await finish(run);
    await queued.queuedMessageTick();
    expect(await followers(run)).toHaveLength(0);
    await expect(say(run, 'Too late')).rejects.toThrow('The run has ended meanwhile');
  });

  it.each(['cancelled', 'failed', 'interrupted'])(
    'keeps the message when the run ends %s, until a person sends it',
    async (status) => {
      const run = await launch();
      const m = await say(run, 'Try again');
      await expect(queued.sendNow(run)).rejects.toThrow('The run still works');
      await finish(run, status);
      await queued.queuedMessageTick();
      expect(await followers(run)).toHaveLength(0);
      expect(await waiting(run)).toMatchObject({ prompt: 'Try again', error: null });
      expect(await queued.sendNow(run)).toEqual({ runId: m.id });
      expect(await followers(run)).toHaveLength(1);
      await expect(queued.sendNow(run)).rejects.toThrow('already sent or removed');
    },
  );

  it('keeps the message with the reason when the session is busy, and tries once', async () => {
    const run = await launch();
    await say(run, 'Second thought');
    await finish(run);
    const { continueRun } = await import('../apps/api/src/continue-run');
    await continueRun(run, 'By hand', randomUUID());
    await queued.queuedMessageTick();
    expect((await waiting(run)).error).toBe('A run is still working on this');
    expect(await followers(run)).toHaveLength(1);
  });

  it('gives a workflow step the message before the workflow moves on', async () => {
    const [w] = await sql`INSERT INTO workflows(name,project_id,enabled)
      VALUES(${'Queue ' + randomUUID()},${projectId},true) RETURNING id`;
    const steps: [string, object][] = [
      ['Develop', { on_complete: { step: 'Review' } }],
      ['Review', { on_complete: { end: true } }],
    ];
    for (const [i, [name, transition]] of steps.entries())
      await sql`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition,approval_before)
        VALUES(${w.id},${i},${name},'role',${role},${'Do ' + name},${sql.json(transition)},false)`;
    const [t] =
      await sql`INSERT INTO tasks(title,source_id) VALUES('Queue task',${sourceId}) RETURNING id`;
    const { id } = await workflows.startInstance(w.id, t.id);
    const instance = async () =>
      (
        await sql`SELECT i.current_run_id AS run, s.name FROM workflow_instances i
          JOIN workflow_steps s ON s.id=i.current_step_id WHERE i.id=${id}`
      )[0];
    const develop = (await instance()).run;
    const m = await say(develop, 'And the docs');
    await finish(develop);
    // Left to the workflow, so the two never both start a run.
    await queued.queuedMessageTick();
    expect(await followers(develop)).toHaveLength(0);
    await workflows.workflowTick();
    expect(await instance()).toEqual({ run: m.id, name: 'Develop' });
    expect((await row(m.id)).prompt).toBe('And the docs');
    expect(await waiting(develop)).toBeUndefined();

    await finish(m.id);
    await workflows.workflowTick();
    expect((await instance()).name).toBe('Review');
  });

  it('sends a chat message with its model, in the same conversation', async () => {
    const { conversation, run } = await chat.startConversation(
      { agentId, projectId, prompt: 'Hello' },
      randomUUID(),
    );
    await queued.queueMessage(run.id, { prompt: 'Next', effort: 'high' });
    const { conversationWithTurns } = await import('../apps/api/src/conversation-routes');
    expect((await conversationWithTurns(conversation.id)).queued).toMatchObject([
      { runId: run.id, prompt: 'Next' },
    ]);
    await finish(run.id);
    await queued.queuedMessageTick();
    const after = await conversationWithTurns(conversation.id);
    expect(after.queued).toHaveLength(0);
    expect(after.turns.map((x: any) => [x.prompt, x.effort])).toEqual([
      ['Hello', null],
      ['Next', 'high'],
    ]);
  });

  it('says why a run takes no messages', async () => {
    const id = randomUUID();
    await sql`INSERT INTO runs(id,project_id,provider,prompt,status,input)
      VALUES(${id},${projectId},'openrouter','Loop','running','{}')`;
    expect((await queued.runMessages(id)).messageBlocked).toContain('keeps no session');
    await expect(say(id, 'Hi')).rejects.toThrow('keeps no session');
    await sql`UPDATE runs SET status='cancelled' WHERE id=${id}`;
    expect((await queued.runMessages(id)).messageBlocked).toBeNull();
  });
});
