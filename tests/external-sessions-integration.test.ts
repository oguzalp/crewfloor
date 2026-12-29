import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
// Integration tests are opt-in and require an isolated database ending in _test.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('external session content (#236)', () => {
  let sql: any, service: any, content: typeof import('../apps/api/src/external-session-events');
  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    const { migrate } = await import('../apps/api/src/migrate');
    await migrate();
    service = await import('../apps/api/src/service');
    content = await import('../apps/api/src/external-session-events');
  });
  afterAll(async () => {
    await (await import('../apps/api/src/db')).closeDatabase();
  });
  const hook = (provider: string, nativeId: string, data: Record<string, unknown> = {}) => ({
    id: randomUUID(),
    runId: null,
    sourceId: `hook:${randomUUID()}`,
    sequence: 0,
    type: 'session',
    at: new Date().toISOString(),
    data: {
      nativeId,
      provider,
      evidence: 'hook',
      path: '/outside/project',
      status: 'running',
      activity: 'Using Bash',
      ...data,
    },
  });

  it('stores content items in order, outside events and sessions.data, once per event', async () => {
    const nativeId = randomUUID();
    const id = `claude:${nativeId}`;
    const first = hook('claude', nativeId, {
      transcriptPath: '/home/me/.claude/projects/p/x.jsonl',
      content: [{ kind: 'tool_call', text: 'api_key=sk-ant-abcdefghijklmnop', toolName: 'Bash' }],
    });
    await service.ingest(first);
    await service.ingest(first);
    await service.ingest(
      hook('claude', nativeId, { content: [{ kind: 'tool_result', text: 'ok', toolUseId: 'u1' }] }),
    );
    await service.ingest(hook('claude', nativeId));
    const page = await content.listSessionEvents(id, 0, 200);
    expect(page.events.map((e) => [e.seq, e.kind])).toEqual([
      [1, 'tool_call'],
      [2, 'tool_result'],
    ]);
    expect(page.events[0].text).toBe('api_key=[REDACTED]');
    expect(page.events[1].toolUseId).toBe('u1');
    expect(page.next).toBeNull();
    const [session] = await sql`SELECT data FROM sessions WHERE id=${id}`;
    expect(session.data).not.toHaveProperty('content');
    expect(session.data.transcriptPath).toBe('/home/me/.claude/projects/p/x.jsonl');
    expect(session.data.activities).toHaveLength(3);
    const [event] = await sql`SELECT data FROM events WHERE id=${first.id}`;
    expect(event.data).not.toHaveProperty('content');
    const second = await content.listSessionEvents(id, 1, 1);
    expect(second.events.map((e) => e.seq)).toEqual([2]);
    expect(second.next).toBe(2);
  });

  it('rejects malformed content and an unknown session', async () => {
    await expect(
      service.ingest(hook('codex', randomUUID(), { content: [{ kind: 'secret', text: 'x' }] })),
    ).rejects.toThrow();
    await expect(content.listSessionEvents('codex:missing', 0, 10)).rejects.toThrow(
      'Session not found',
    );
  });

  it('refuses a malformed session observation instead of coercing it (#48)', async () => {
    for (const data of [{ nativeId: 42 }, { provider: 'other' }, { status: { x: 1 } }])
      await expect(service.ingest(hook('codex', randomUUID(), data))).rejects.toThrow();
    const nativeId = randomUUID();
    await service.ingest(hook('codex', nativeId, { title: 'Fix it', extra: 'kept' }));
    const [row] = await sql`SELECT title, data FROM sessions WHERE id = ${'codex:' + nativeId}`;
    expect(row.title).toBe('Fix it');
    expect(row.data.extra).toBe('kept');
  });

  it('trims the oldest bodies over the per-session cap', async () => {
    const nativeId = randomUUID();
    const id = `codex:${nativeId}`;
    for (const text of ['a'.repeat(400), 'b'.repeat(400), 'c'.repeat(400)])
      await service.ingest(hook('codex', nativeId, { content: [{ kind: 'prompt', text }] }));
    const { db } = await import('../apps/api/src/db');
    await content.trimSessionContent(db, id, 900);
    const rows =
      await sql`SELECT seq, text, bytes, data FROM external_session_events WHERE session_id=${id} ORDER BY seq`;
    expect(rows.map((r: any) => r.text?.[0] ?? null)).toEqual([null, 'b', 'c']);
    expect(rows[0]).toMatchObject({ bytes: 0, data: { trimmed: true } });
  });

  it('follows retention and deletes one provider content only', async () => {
    const claude = randomUUID();
    const cursor = randomUUID();
    await service.ingest(hook('claude', claude, { content: [{ kind: 'prompt', text: 'one' }] }));
    await service.ingest(hook('cursor', cursor, { content: [{ kind: 'prompt', text: 'two' }] }));
    await sql`UPDATE external_session_events SET stored_at = now() - interval '40 days' WHERE session_id=${`claude:${claude}`}`;
    await content.pruneSessionContent(30);
    expect((await content.listSessionEvents(`claude:${claude}`, 0, 10)).events).toHaveLength(0);
    expect((await content.listSessionEvents(`cursor:${cursor}`, 0, 10)).events).toHaveLength(1);
    expect(await content.deleteCapturedContent('cursor')).toBeGreaterThanOrEqual(1);
    expect((await content.listSessionEvents(`cursor:${cursor}`, 0, 10)).events).toHaveLength(0);
    expect((await sql`SELECT 1 FROM sessions WHERE id=${`cursor:${cursor}`}`).length).toBe(1);
  });

  it('corrects the date of history rows that are no longer refreshed (#242)', async () => {
    const changed = Math.floor(Date.now() / 1000) - 5 * 86_400;
    const add = async (data: Record<string, unknown>) => {
      const native = randomUUID();
      await service.ingest(hook('codex', native, data));
      await sql`UPDATE sessions SET last_seen = now() WHERE id=${`codex:${native}`}`;
      return `codex:${native}`;
    };
    const stamped = await add({ evidence: 'history', updatedAt: changed });
    const undated = await add({ evidence: 'history' });
    const live = await add({ evidence: 'hook', updatedAt: changed });
    const file = 'apps/api/migrations/0103_codex_history_last_seen.up.sql';
    await sql.unsafe(await readFile(file, 'utf8'));
    const seen = async (id: string) =>
      (await sql`SELECT last_seen FROM sessions WHERE id=${id}`)[0].last_seen.getTime();
    expect(await seen(stamped)).toBe(changed * 1000);
    for (const id of [undated, live]) expect(await seen(id)).toBeGreaterThan(changed * 1000);
  });

  it('removes a session and its subagents, keeps it hidden for older hooks, shows it on a newer one (#284)', async () => {
    const native = randomUUID();
    const id = `claude:${native}`;
    const later = (ms: number) => new Date(Date.now() + ms).toISOString();
    await service.ingest(hook('claude', native, { content: [{ kind: 'prompt', text: 'hi' }] }));
    await service.ingest(hook('claude', randomUUID(), { parentId: native }));
    expect(await content.removeSession(id)).toEqual({ removed: 2 });
    const hidden =
      await sql`SELECT id FROM sessions WHERE (id=${id} OR parent_id=${id}) AND hidden_at IS NOT NULL`;
    expect(hidden).toHaveLength(2);
    expect((await content.listSessionEvents(id, 0, 10)).events).toHaveLength(0);
    // An older observation (late hook, history rediscovery) keeps it hidden.
    await service.ingest({
      ...hook('claude', native),
      at: new Date(Date.now() - 60_000).toISOString(),
    });
    expect((await sql`SELECT hidden_at FROM sessions WHERE id=${id}`)[0].hidden_at).not.toBeNull();
    await service.ingest({ ...hook('claude', native), at: later(5_000) });
    expect((await sql`SELECT hidden_at FROM sessions WHERE id=${id}`)[0].hidden_at).toBeNull();
  });

  it('replaces stored content with a loaded transcript, even an old one (#242)', async () => {
    const native = randomUUID();
    const id = `codex:${native}`;
    await service.ingest(hook('codex', native, { content: [{ kind: 'prompt', text: 'late' }] }));
    const old = new Date(Date.now() - 60 * 86_400_000).toISOString();
    const item = (text: string) => ({ kind: 'prompt', text, key: text, at: old });
    const at = new Date().toISOString();
    const load = (data: Record<string, unknown>) =>
      service.ingest(hook('codex', native, { transcript: true, evidence: 'history', ...data }));
    await load({ transcriptReset: true, content: [item('one'), item('two')] });
    await load({ content: [item('two'), item('three')] });
    await load({ transcriptLoad: { at } });
    await content.pruneSessionContent(30);
    const page = await content.listSessionEvents(id, 0, 10);
    expect(page.events.map((e) => e.text)).toEqual(['one', 'two', 'three']);
    // A later observation keeps the outcome, which the page watches.
    await service.ingest(hook('codex', native));
    const [row] = await sql`SELECT data FROM sessions WHERE id=${id}`;
    expect(row.data.transcriptLoad).toEqual({ at });
  });

  it('reads backwards from the newest item (#242)', async () => {
    const native = randomUUID();
    const id = `claude:${native}`;
    const items = ['1', '2', '3', '4', '5'].map((text) => ({ kind: 'prompt', text }));
    await service.ingest(hook('claude', native, { content: items }));
    const latest = await content.listSessionEvents(id, 0, 2, 'latest');
    expect(latest.events.map((e) => e.text)).toEqual(['4', '5']);
    expect(latest).toMatchObject({ previous: 4, next: null });
    const before = await content.listSessionEvents(id, 0, 2, 4);
    expect(before.events.map((e) => e.text)).toEqual(['2', '3']);
    const first = await content.listSessionEvents(id, 0, 2, 2);
    expect(first.events.map((e) => e.text)).toEqual(['1']);
    expect(first.previous).toBeNull();
  });

  it('queues a load for Claude and Codex root sessions only (#242)', async () => {
    const native = randomUUID();
    const child = randomUUID();
    const cursor = randomUUID();
    await service.ingest(hook('claude', native, { transcriptPath: '/x/t.jsonl' }));
    await service.ingest(hook('claude', child, { parentId: native }));
    await service.ingest(hook('cursor', cursor));
    await content.requestTranscriptLoad(`claude:${native}`);
    const queued =
      await sql`SELECT payload FROM commands WHERE type='load-transcript' AND payload->>'nativeId'=${native}`;
    expect(queued.map((c: any) => c.payload)).toEqual([
      {
        provider: 'claude',
        nativeId: native,
        path: '/outside/project',
        transcriptPath: '/x/t.jsonl',
      },
    ]);
    for (const [id, error] of [
      [`claude:${child}`, 'subagent'],
      [`cursor:${cursor}`, 'no transcript'],
      ['claude:nope', 'not found'],
    ])
      await expect(content.requestTranscriptLoad(id)).rejects.toThrow(error);
  });

  it('dates Codex history by its last change and keeps a removed one hidden (#242)', async () => {
    const native = randomUUID();
    const id = `codex:${native}`;
    const changed = Math.floor(Date.now() / 1000) - 5 * 86_400;
    const history = (updatedAt?: number) =>
      service.ingest(hook('codex', native, { evidence: 'history', updatedAt }));
    await history(); // Stored before #242: seen "now".
    await history(changed);
    const [row] = await sql`SELECT last_seen FROM sessions WHERE id=${id}`;
    expect(row.last_seen.getTime()).toBe(changed * 1000);
    await content.removeSession(id);
    await history(changed);
    expect((await sql`SELECT hidden_at FROM sessions WHERE id=${id}`)[0].hidden_at).not.toBeNull();
  });

  it('refuses to remove a managed session and an unknown one (#284)', async () => {
    const id = `codex:${randomUUID()}`;
    await sql`INSERT INTO sessions (id, provider, title, managed) VALUES (${id}, 'codex', 'Run', true)`;
    await expect(content.removeSession(id)).rejects.toThrow(/managed/);
    await expect(content.removeSession('claude:missing')).rejects.toThrow(/not found/);
  });

  it('removes external sessions not seen for the given hours (#284)', async () => {
    const stale = randomUUID();
    const fresh = randomUUID();
    await service.ingest(hook('cursor', stale));
    await service.ingest(hook('cursor', fresh));
    await sql`UPDATE sessions SET last_seen = now() - interval '2 days' WHERE id=${`cursor:${stale}`}`;
    await content.removeStaleSessions(24);
    const rows =
      await sql`SELECT id, hidden_at FROM sessions WHERE id IN (${`cursor:${stale}`}, ${`cursor:${fresh}`})`;
    const hiddenOf = (id: string) => rows.find((r: any) => r.id === id).hidden_at;
    expect(hiddenOf(`cursor:${stale}`)).not.toBeNull();
    expect(hiddenOf(`cursor:${fresh}`)).toBeNull();
  });

  describe('transcript tail (#238)', () => {
    const tail = (nativeId: string, data: Record<string, unknown>, at = new Date()) => ({
      ...hook('claude', nativeId, { transcript: true, status: 'unknown', ...data }),
      at: at.toISOString(),
    });
    const usage = (messageId: string, input: number, output: number, cacheRead = 0) => ({
      inputTokens: input,
      outputTokens: output,
      data: { messageId, cacheReadTokens: cacheRead, cacheCreationTokens: 1 },
    });

    it('stores an item once per key, from the hook or the transcript, also when re-sent', async () => {
      const nativeId = randomUUID();
      const id = `claude:${nativeId}`;
      const call = { kind: 'tool_call', toolName: 'Bash', toolUseId: 't1', key: 'tool_use:t1' };
      await service.ingest(hook('claude', nativeId, { content: [{ ...call, text: 'hook' }] }));
      const lines = [
        { ...call, text: 'transcript' },
        { kind: 'assistant', text: 'hi', key: 'a1:0', at: '2026-12-07T09:00:00.000Z' },
        { kind: 'assistant', text: 'hi', key: 'a1:0' },
      ];
      await service.ingest(tail(nativeId, { content: lines }));
      await service.ingest(tail(nativeId, { content: lines }));
      const { events } = await content.listSessionEvents(id, 0, 200);
      expect(events.map((e) => [e.kind, e.text, e.data.key])).toEqual([
        ['tool_call', 'hook', 'tool_use:t1'],
        ['assistant', 'hi', 'a1:0'],
      ]);
      expect(events[1].at).toBe('2026-12-07T09:00:00.000Z');
    });

    it('adds content without changing status, last seen or activities', async () => {
      const nativeId = randomUUID();
      const id = `claude:${nativeId}`;
      const seen = new Date(Date.now() - 5000);
      await service.ingest({
        ...hook('claude', nativeId, { status: 'idle', activity: 'Response finished' }),
        at: seen.toISOString(),
      });
      await service.ingest(
        tail(nativeId, {
          model: 'claude-opus-4-5',
          contextTokens: 23100,
          contextWindow: 200000,
          content: [{ kind: 'assistant', text: 'late reply', key: 'late:0' }],
        }),
      );
      const [row] = await sql`SELECT status, last_seen, data FROM sessions WHERE id=${id}`;
      expect(row.status).toBe('idle');
      expect(new Date(row.last_seen).getTime()).toBe(seen.getTime());
      expect(row.data).toMatchObject({
        model: 'claude-opus-4-5',
        contextTokens: 23100,
        contextWindow: 200000,
      });
      expect(row.data.activities).toHaveLength(1);
      // A later hook without them keeps the model and context size.
      await service.ingest(hook('claude', nativeId, { contextTokens: 'big', contextWindow: 0 }));
      const [after] = await sql`SELECT data FROM sessions WHERE id=${id}`;
      expect(after.data).toMatchObject({
        model: 'claude-opus-4-5',
        contextTokens: 23100,
        contextWindow: 200000,
      });
      expect(after.data.activities).toHaveLength(2);
    });

    it('creates a subagent session from the transcript under its parent', async () => {
      const parent = randomUUID();
      const child = randomUUID();
      await service.ingest(hook('claude', parent));
      await service.ingest(
        tail(child, { parentId: parent, content: [{ kind: 'assistant', text: 'sub' }] }),
      );
      const [row] = await sql`SELECT parent_id, status FROM sessions WHERE id=${`claude:${child}`}`;
      expect(row).toMatchObject({ parent_id: `claude:${parent}`, status: 'unknown' });
    });

    it('totals usage over all items, once per provider message', async () => {
      const nativeId = randomUUID();
      const id = `claude:${nativeId}`;
      await service.ingest(hook('claude', nativeId, { content: [{ kind: 'prompt', text: 'p' }] }));
      expect((await content.listSessionEvents(id, 0, 10)).usage).toBeNull();
      await service.ingest(
        tail(nativeId, {
          content: [
            { kind: 'thinking', text: 't', key: 'm1:0', ...usage('msg_1', 10, 40, 500) },
            { kind: 'assistant', text: 'a', key: 'm1:1', ...usage('msg_1', 10, 90, 500) },
            { kind: 'assistant', text: 'b', key: 'm2:0', ...usage('msg_2', 3, 7, 600) },
          ],
        }),
      );
      const page = await content.listSessionEvents(id, 0, 1);
      expect(page.next).toBe(1);
      expect(page.usage).toEqual({ input: 13, output: 97, cacheRead: 1100, cacheCreation: 2 });
    });

    it('refuses a text token count and still reads usage over a bad stored row (#48)', async () => {
      const nativeId = randomUUID();
      const id = `claude:${nativeId}`;
      const bad = { ...usage('msg_x', 1, 1), data: { messageId: 'msg_x', cacheReadTokens: 'abc' } };
      await expect(
        service.ingest(tail(nativeId, { content: [{ kind: 'assistant', text: 'x', ...bad }] })),
      ).rejects.toThrow();
      await service.ingest(
        tail(nativeId, {
          content: [{ kind: 'assistant', text: 'a', key: 'k1', ...usage('msg_1', 5, 6, 7) }],
        }),
      );
      // A row written before validation existed: the read skips the bad count instead of failing.
      await sql`UPDATE external_session_events SET data = data || '{"cacheReadTokens":"abc"}'
        WHERE session_id = ${id}`;
      const page = await content.listSessionEvents(id, 0, 10);
      expect(page.usage).toEqual({ input: 5, output: 6, cacheRead: 0, cacheCreation: 1 });
    });
  });
});
