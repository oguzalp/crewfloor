import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
// Opt-in like integration.test.ts: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('Agent notes on PostgreSQL (#191)', () => {
  let sql: any, service: any, notes: any, continueRun: any;
  let projectId: string, otherProject: string, agentId: string;
  const by = () => ({ agentId, userId: null });
  const newAgent = async (runtime = 'claude') => {
    let connection = null;
    if (runtime === 'openrouter')
      [{ id: connection }] =
        await sql`INSERT INTO connections(name,kind,credential_ref) VALUES(${'or ' + randomUUID()},'openrouter_key','OPENROUTER_API_KEY') RETURNING id`;
    const [{ id }] =
      await sql`INSERT INTO agents(name,role,runtime,acp_agent,connection_id,instructions,permissions,max_concurrent_runs)
        VALUES(${'Ada ' + randomUUID().slice(0, 6)},'Dev',${runtime},${runtime === 'acp' ? 'opencode' : null},${connection},'Be careful.',
          ${sql.json({ read: 'allow', write: 'allow', bash: 'allow', push: 'ask', merge: 'deny', external: 'ask' })},8) RETURNING id`;
    return id as string;
  };
  const launch = (more: object = {}) =>
    service.enqueueRun({ projectId, agentId, prompt: 'Fix it', ...more });
  const row = async (id: string) => (await sql`SELECT * FROM runs WHERE id=${id}`)[0];
  /** Dispatches the run and returns its launch command's payload. */
  const start = async (run: { id: string }) => {
    await sql`INSERT INTO settings(key,value) VALUES('runner',${sql.json({ lastSeen: new Date().toISOString() })})
      ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`;
    await service.dispatch();
    const [command] =
      await sql`SELECT payload FROM commands WHERE run_id=${run.id} AND type='launch'`;
    return command.payload;
  };
  const event = (runId: string, type: string, data: object) =>
    service.ingest({
      id: randomUUID(),
      runId,
      sourceId: randomUUID(),
      sequence: 0,
      type,
      data,
      at: new Date().toISOString(),
    });
  /** The platform tool as an active run calls it. */
  const suggest = async (run: { id: string }, text: string, replaces?: number) =>
    notes.suggestNote(
      { ...(await activeRun(run.id)) },
      { text, ...(replaces ? { replaces } : {}) },
    );
  const activeRun = async (id: string) => {
    const r = await row(id);
    return { id, agentId: r.agent_id, projectId: r.project_id, input: r.input };
  };
  const mine = async (state?: string) =>
    (await notes.agentNotes(agentId)).filter((n: any) => !state || n.state === state);

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    service = await import('../apps/api/src/service');
    notes = await import('../apps/api/src/agent-notes');
    ({ continueRun } = await import('../apps/api/src/continue-run'));
    await sql`INSERT INTO settings(key,value) VALUES('concurrency','{"maxRuns":8}')
      ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`;
    [projectId, otherProject] = [randomUUID(), randomUUID()];
    for (const id of [projectId, otherProject])
      await sql`INSERT INTO projects(id,name,path) VALUES(${id},'notes',${'/test/' + id})`;
  });
  beforeEach(async () => {
    await sql`UPDATE runs SET status='completed' WHERE status IN ('queued','dispatching','running','waiting_approval')`;
    agentId = await newAgent();
  });
  afterAll(async () => {
    await sql`DELETE FROM settings WHERE key='concurrency'`;
    // Other files roll old migrations back, which knew no ACP agents and runs.
    const mine = sql`SELECT id FROM runs WHERE project_id IN (${projectId},${otherProject})`;
    await sql`DELETE FROM commands WHERE run_id IN (${mine})`;
    await sql`DELETE FROM runs WHERE id IN (${mine})`;
    await sql`DELETE FROM agents WHERE runtime='acp'`;
    await sql`UPDATE runs SET status='completed' WHERE status IN ('queued','dispatching','running','waiting_approval')`;
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('gives kept notes to new runs of this agent in this project only, byte for byte', async () => {
    await notes.addNote(by(), { projectId, text: 'First note' });
    await notes.addNote(by(), { projectId, text: 'Second note' });
    const [a, b, elsewhere] = [
      await launch(),
      await launch(),
      await launch({ projectId: otherProject }),
    ];
    const first = await start(a);
    expect(first.instructions).toMatch(/^Be careful\.\n\n## Notes from earlier work/);
    expect(first.instructions).toMatch(/\n1\. First note\n2\. Second note$/);
    expect((await start(b)).instructions).toBe(first.instructions);
    expect((await start(elsewhere)).instructions).toBe('Be careful.');
    const stored = (await row(a.id)).input;
    expect(stored.notes.map((n: any) => n.text)).toEqual(['First note', 'Second note']);
    expect(stored.instructions).toBe('Be careful.');
    agentId = await newAgent();
    expect((await start(await launch())).instructions).toBe('Be careful.');
  });

  it.each(['codex', 'openrouter', 'acp'])('reaches %s agents too', async (runtime) => {
    agentId = await newAgent(runtime);
    await notes.addNote(by(), { projectId, text: 'Only note' });
    const payload = await start(await launch());
    expect(payload.provider).toBe(runtime);
    expect(payload.instructions).toMatch(/\n1\. Only note$/);
  });

  it('keeps a suggestion out of every run until it is kept, and holds nothing up', async () => {
    const run = await launch();
    expect((await start(run)).suggestNotes).toBe(true);
    await event(run.id, 'status', { status: 'running' });
    expect(await suggest(run, 'Port 4000')).toEqual({ known: false });
    expect(await suggest(run, 'port  4000')).toEqual({ known: true });
    expect((await row(run.id)).status).toBe('running');
    expect(await sql`SELECT 1 FROM approvals WHERE run_id=${run.id}`).toHaveLength(0);
    await event(run.id, 'status', { status: 'completed' });
    expect((await row(run.id)).status).toBe('completed');
    // Still there after the run ended.
    const [card] = (await notes.listNoteSuggestions()).filter((n: any) => n.agentId === agentId);
    expect(card).toMatchObject({ text: 'Port 4000', runId: run.id, state: 'waiting' });
    expect((await start(await launch())).instructions).toBe('Be careful.');
    await notes.keepNote(by(), card.id, {});
    await expect(notes.keepNote(by(), card.id, {})).rejects.toThrow('already kept');
    expect((await start(await launch())).instructions).toMatch(/\n1\. Port 4000$/);
    // Deleting the run keeps the note.
    await sql`DELETE FROM commands WHERE run_id=${run.id}`;
    await sql`DELETE FROM runs WHERE id=${run.id}`;
    expect(await mine('kept')).toMatchObject([{ text: 'Port 4000', runId: null }]);
  });

  it('puts a better text in the old one’s place only once it is kept', async () => {
    for (const text of ['One', 'Two']) await notes.addNote(by(), { projectId, text });
    const run = await launch();
    await start(run);
    await suggest(run, 'One, better', 1);
    await expect(suggest(run, 'Nine', 9)).rejects.toThrow('no note number 9');
    const [waiting] = await mine('waiting');
    expect(waiting).toMatchObject({ replacesText: 'One' });
    expect((await start(await launch())).instructions).toMatch(/\n1\. One\n2\. Two$/);
    await notes.keepNote(by(), waiting.id, { text: 'One, edited' });
    expect((await mine()).map((n: any) => n.text)).toEqual(['One, edited', 'Two']);
    expect((await start(await launch())).instructions).toMatch(/\n1\. One, edited\n2\. Two$/);
    // A note deleted meanwhile cannot be replaced, and a waiting better text becomes a new note.
    await suggest(run, 'Two, better', 2);
    const [two] = (await mine('kept')).filter((n: any) => n.text === 'Two');
    await notes.deleteNote(agentId, two.id);
    await expect(suggest(run, 'Two again', 2)).rejects.toThrow('deleted in the meantime');
    const [left] = await mine('waiting');
    await notes.keepNote(by(), left.id, {});
    expect((await mine()).map((n: any) => n.text)).toEqual(['One, edited', 'Two, better']);
  });

  it('keeps the notes a session started with', async () => {
    const note = await notes.addNote(by(), { projectId, text: 'Old text' });
    const run = await launch();
    const first = await start(run);
    await sql`UPDATE runs SET worktree='/wt/n' WHERE id=${run.id}`;
    await event(run.id, 'status', { status: 'running' });
    await event(run.id, 'session', { provider: 'claude', nativeId: randomUUID(), root: true });
    await event(run.id, 'status', { status: 'completed' });
    await notes.editNote(by(), note.id, { text: 'New text' });
    const next = await continueRun(run.id, 'Go on', randomUUID());
    expect((await start(next)).instructions).toBe(first.instructions);
    expect((await row(next.id)).input.notes).toEqual([{ id: note.id, text: 'Old text' }]);
    expect((await start(await launch())).instructions).toMatch(/\n1\. New text$/);
  });

  it('refuses the 21st note and the fourth suggestion, also after one was discarded', async () => {
    const run = await launch();
    await start(run);
    for (const n of [1, 2, 3]) await suggest(run, `Tip ${n}`);
    await notes.deleteNote(agentId, (await mine('waiting'))[0].id);
    await expect(suggest(run, 'Tip 4')).rejects.toThrow('at most 3 notes');
    await expect(suggest(run, 'x'.repeat(301))).rejects.toThrow('at most 300 characters');
    for (let n = 1; n <= 20; n++) await notes.addNote(by(), { projectId, text: `Note ${n}` });
    await expect(notes.addNote(by(), { projectId, text: 'Note 21' })).rejects.toThrow('20 notes');
    await expect(notes.addNote(by(), { projectId, text: 'note 1' })).rejects.toThrow('already has');
    await expect(notes.keepNote(by(), (await mine('waiting'))[0].id, {})).rejects.toThrow(
      '20 notes',
    );
    const full = await launch();
    await start(full);
    await expect(suggest(full, 'One more')).rejects.toThrow('replaces');
    expect(await suggest(full, 'Note 1, better', 1)).toEqual({ known: false });
    // Another project has its own limit.
    await notes.addNote(by(), { projectId: otherProject, text: 'Note 21' });
  });

  it('holds the limit of a run under parallel calls', async () => {
    const run = await launch();
    await start(run);
    const results = await Promise.allSettled([1, 2, 3, 4, 5].map((n) => suggest(run, `P ${n}`)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    expect(await mine('waiting')).toHaveLength(3);
  });

  it('stores no key, neither in the note nor in the timeline', async () => {
    const run = await launch();
    await start(run);
    const key = 'sk-ant-' + 'a1B2'.repeat(10);
    await suggest(run, `Use ${key} for the API`);
    const [note] = await mine('waiting');
    expect(note.text).not.toContain(key);
    const events = await sql`SELECT data::text AS d FROM events WHERE run_id=${run.id}`;
    expect(events.map((e: any) => e.d).join()).not.toContain(key);
  });

  it('suggests nothing when the switch is off or the agent is retired', async () => {
    const note = await notes.addNote(by(), { projectId, text: 'Kept' });
    const run = await launch();
    await start(run);
    await suggest(run, 'Waiting');
    await sql`UPDATE agents SET suggest_notes=false WHERE id=${agentId}`;
    await expect(suggest(run, 'Late')).rejects.toThrow('does not suggest notes');
    const quiet = await start(await launch());
    expect(quiet).not.toHaveProperty('suggestNotes');
    expect(quiet.instructions).toMatch(/\n1\. Kept$/);
    await sql`UPDATE agents SET archived_at=now() WHERE id=${agentId}`;
    const cards = await notes.listNoteSuggestions();
    expect(cards.filter((n: any) => n.agentId === agentId)).toEqual([]);
    await expect(notes.editNote(by(), note.id, { text: 'New' })).rejects.toThrow('archived');
    await notes.deleteNote(agentId, note.id);
    expect(await mine('kept')).toEqual([]);
  });

  it('changes a note only through its own agent', async () => {
    const note = await notes.addNote(by(), { projectId, text: 'Mine' });
    const other = { agentId: await newAgent(), userId: null };
    await expect(notes.editNote(other, note.id, { text: 'x' })).rejects.toThrow('Note not found');
    await expect(notes.deleteNote(other.agentId, note.id)).rejects.toThrow('Note not found');
    await expect(notes.agentNotes(randomUUID())).rejects.toThrow('Agent not found');
  });
});
