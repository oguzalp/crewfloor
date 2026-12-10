import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
// Opt-in like the other integration tests: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('Conversations on PostgreSQL (#122)', () => {
  let sql: any, service: any, chat: any, errors: any;
  let projectId: string, codexId: string, routerId: string;
  const permissions = {
    read: 'allow',
    write: 'allow',
    bash: 'ask',
    push: 'deny',
    merge: 'deny',
    external: 'ask',
  };
  const agent = async (runtime: string, model: string, effort: string | null, connection = null) =>
    (
      await sql`INSERT INTO agents(name,role,runtime,model,effort,connection_id,permissions,max_concurrent_runs)
        VALUES(${'Chat ' + randomUUID().slice(0, 6)},'dev',${runtime},${model},${effort},${connection},${sql.json(permissions)},8)
        RETURNING id`
    )[0].id as string;
  const start = (agentId: string, prompt: string, extra = {}, key = randomUUID()) =>
    chat.startConversation({ agentId, projectId, prompt, ...extra }, key);
  const runRow = async (id: string) => (await sql`SELECT * FROM runs WHERE id=${id}`)[0];
  const finish = (id: string, status = 'completed', patch: Record<string, string> = {}) =>
    sql`UPDATE runs SET status=${status}, session_id=${patch.session ?? null},
      worktree=${patch.worktree ?? null} WHERE id=${id}`;
  const event = (runId: string, type: string, data: any, sequence = 0) => ({
    id: randomUUID(),
    runId,
    sourceId: `test:${runId}:${type}:${sequence}`,
    sequence,
    type,
    data,
    at: new Date().toISOString(),
  });

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    service = await import('../apps/api/src/service');
    chat = await import('../apps/api/src/conversations');
    errors = await import('../apps/api/src/errors');
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'chat',${'/test/' + projectId})`;
    codexId = await agent('codex', '', 'high');
    const [connection] =
      await sql`INSERT INTO connections(name,kind,credential_ref) VALUES(${'Router ' + randomUUID()},'openrouter_key','CREWFLOOR_TEST_CHAT_KEY') RETURNING id`;
    routerId = await agent('openrouter', 'openai/gpt-test', null, connection.id);
  });
  afterAll(async () => {
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('creates the conversation and its first run once per key', async () => {
    const key = randomUUID();
    const prompt = 'x'.repeat(70);
    const first = await start(codexId, prompt, {}, key);
    expect(first.conversation).toMatchObject({ agentId: codexId, title: 'x'.repeat(60) });
    expect(first.run).toMatchObject({ id: key, conversationId: first.conversation.id });
    expect(first.run.input.effort).toBe('high');
    const again = await start(codexId, prompt, {}, key);
    expect(again.run.id).toBe(key);
    expect(again.conversation.id).toBe(first.conversation.id);
    const count = await sql`SELECT count(*)::int AS n FROM conversations WHERE agent_id=${codexId}`;
    expect(count[0].n).toBe(1);
  });

  it('refuses a message while the latest run is active, and after an interruption', async () => {
    const { conversation, run } = await start(codexId, 'Hello');
    const send = () => chat.sendMessage(conversation.id, { prompt: 'Next' }, randomUUID());
    await expect(send()).rejects.toThrow('Wait for the current reply');
    await expect(send()).rejects.toBeInstanceOf(errors.ConflictError);
    await finish(run.id, 'interrupted');
    await expect(send()).rejects.toThrow('Inspect the interrupted run first');
  });

  it('continues the session and worktree, overriding model and effort per message', async () => {
    const { conversation, run } = await start(codexId, 'Plan it');
    await finish(run.id, 'completed', { session: 'thread-1', worktree: '/tmp/wt-1' });
    const key = randomUUID();
    const next = await chat.sendMessage(
      conversation.id,
      { prompt: 'Do it', model: 'gpt-6.2-sol', effort: 'low' },
      key,
    );
    expect(next).toMatchObject({ conversationId: conversation.id, status: 'queued' });
    expect(next.input).toMatchObject({
      sessionId: 'thread-1',
      worktree: '/tmp/wt-1',
      model: 'gpt-6.2-sol',
      effort: 'low',
    });
    // A replay of the key returns the same run, although it is now the active one.
    expect((await chat.sendMessage(conversation.id, { prompt: 'Do it' }, key)).id).toBe(key);
    await expect(chat.sendMessage(conversation.id, { prompt: 'Other' }, key)).rejects.toThrow(
      'Idempotency key conflict',
    );

    // A failed run without a session resumes the latest run that has one; Default sends the agent's level.
    await finish(next.id, 'failed');
    const third = await chat.sendMessage(conversation.id, { prompt: 'Again' }, randomUUID());
    expect(third.input).toMatchObject({ sessionId: 'thread-1', effort: 'high', model: '' });
  });

  it('retries a chat run as a message in its conversation; refuses a workflow step run', async () => {
    const { retryRun } = await import('../apps/api/src/run-retry');
    const { conversation, run } = await start(codexId, 'Try this');
    await finish(run.id, 'completed', { session: 'thread-r', worktree: '/tmp/wt-r' });
    const failed = await chat.sendMessage(conversation.id, { prompt: 'Then this' }, randomUUID());
    await finish(failed.id, 'failed');
    const again = await retryRun(failed.id, randomUUID());
    expect(again).toMatchObject({ conversationId: conversation.id, prompt: 'Then this' });
    expect(again.input).toMatchObject({ sessionId: 'thread-r', worktree: '/tmp/wt-r' });

    const [step] = await sql`INSERT INTO runs(project_id,provider,prompt,input,status)
      VALUES(${projectId},'claude','step',${sql.json({ projectId, prompt: 'step', workflowInstanceId: randomUUID() })},'failed')
      RETURNING id`;
    await expect(retryRun(step.id, randomUUID())).rejects.toThrow(/workflow step/);
    await expect(retryRun(randomUUID(), randomUUID())).rejects.toThrow(/Run not found/);
  });

  it('refuses a model the runtime does not offer and an unknown agent', async () => {
    await expect(start(codexId, 'Hi', { model: 'not-a-model' })).rejects.toThrow(
      /not available for codex/,
    );
    await expect(start(randomUUID(), 'Hi')).rejects.toThrow('Agent not found');
    const orphans = await sql`SELECT 1 FROM conversations WHERE title='Hi'`;
    expect(orphans).toHaveLength(0);
  });

  it('stores the reply on terminal status and keeps it after retention', async () => {
    const { run } = await start(codexId, 'Answer');
    await service.ingest(event(run.id, 'tool', { name: 'Read' }, 0));
    await service.ingest(event(run.id, 'message', { text: 'Done, token=abc123', delta: false }, 1));
    await service.ingest(event(run.id, 'status', { status: 'completed' }, 2));
    expect((await runRow(run.id)).reply).toBe('Done, token=[REDACTED]');
    await sql`DELETE FROM events WHERE run_id=${run.id}`;
    expect((await runRow(run.id)).reply).toBe('Done, token=[REDACTED]');
  });

  it('gives an OpenRouter message the earlier turns as history, without a session', async () => {
    const { conversation, run } = await start(routerId, 'What is 2+2?');
    await sql`UPDATE runs SET status='completed', reply='4' WHERE id=${run.id}`;
    const next = await chat.sendMessage(conversation.id, { prompt: 'Double it' }, randomUUID());
    expect(next.input.history).toEqual([
      { role: 'user', content: 'What is 2+2?' },
      { role: 'assistant', content: '4' },
    ]);
    expect(next.input.sessionId).toBeUndefined();
  });

  it('refuses a message to an archived conversation until it is unarchived', async () => {
    const routes = await import('../apps/api/src/conversation-routes');
    const { conversation, run } = await start(routerId, 'Archive me');
    await finish(run.id);
    await routes.updateConversation(conversation.id, { archived: true });
    const send = () => chat.sendMessage(conversation.id, { prompt: 'Still there?' }, randomUUID());
    await expect(send()).rejects.toThrow('Unarchive to continue');
    await expect(send()).rejects.toBeInstanceOf(errors.ConflictError);
    await routes.updateConversation(conversation.id, { archived: false });
    expect((await send()).conversationId).toBe(conversation.id);
  });

  it('records the applied effort from the root session event, once', async () => {
    const routes = await import('../apps/api/src/conversation-routes');
    const { conversation, run } = await start(codexId, 'Think hard', { effort: 'high' });
    const session = (applied: string | null, sequence: number) =>
      event(
        run.id,
        'session',
        { provider: 'openrouter', root: true, effort: { requested: 'high', applied } },
        sequence,
      );
    const lowered = session('medium', 0);
    await service.ingest(lowered);
    await service.ingest(lowered);
    expect((await runRow(run.id)).applied_effort).toBe('medium');
    await service.ingest(session(null, 1));
    await service.ingest(event(run.id, 'tool', { name: 'Read', phase: 'started', id: 't1' }, 2));
    await service.ingest(event(run.id, 'tool', { id: 't1', phase: 'completed' }, 3));
    const { turns } = await routes.conversationWithTurns(conversation.id);
    expect(turns[0]).toMatchObject({ effort: 'high', appliedEffort: 'none', tools: ['Read'] });
  });

  it('lists conversations with their latest run, shows turns, and archives', async () => {
    const routes = await import('../apps/api/src/conversation-routes');
    const { conversation, run } = await start(routerId, 'List me');
    const listed = await routes.listConversations({ agentId: routerId });
    expect(listed[0]).toMatchObject({
      id: conversation.id,
      latestRunId: run.id,
      latestStatus: 'queued',
    });
    const { turns } = await routes.conversationWithTurns(conversation.id);
    expect(turns).toEqual([
      expect.objectContaining({ runId: run.id, prompt: 'List me', model: 'openai/gpt-test' }),
    ]);
    await routes.updateConversation(conversation.id, { title: 'Renamed', archived: true });
    const open = await routes.listConversations({ agentId: routerId });
    expect(open.map((c: any) => c.id)).not.toContain(conversation.id);
    const archived = await routes.listConversations({ agentId: routerId, archived: 'true' });
    expect(archived[0]).toMatchObject({ id: conversation.id, title: 'Renamed' });
  });
});
