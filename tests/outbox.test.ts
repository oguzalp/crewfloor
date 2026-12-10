import { beforeEach, describe, it, expect } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { foreignRunError } from '../packages/shared/src';
import { ApiError, flushOutbox } from '../apps/runner/src/outbox';

let dir: string;
let rejectedDir: string;
let reports: string[];
beforeEach(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'outbox-test-'));
  dir = path.join(root, 'outbox');
  rejectedDir = path.join(root, 'outbox-rejected');
  await fs.mkdir(dir);
  reports = [];
});
const put = (id: string, n: number, runId: string | null = 'run') =>
  fs.writeFile(
    path.join(dir, id + '.json'),
    JSON.stringify({ id, runId, sequence: n, at: `2026-01-01T00:00:0${n}Z` }),
  );
const left = async () => (await fs.readdir(dir)).sort();
const flush = (send: (events: any[]) => Promise<unknown>) =>
  flushOutbox({ dir, rejectedDir, send, report: (m) => reports.push(m) });
// Rejects any batch holding the bad event, as /runner/events does for an unknown run.
const rejectBad = async (events: any[]) => {
  if (events.some((e) => e.runId === 'gone'))
    throw new ApiError('API events: 400 Unknown run', 400);
};

describe('flushOutbox', () => {
  it('delivers everything and empties the outbox', async () => {
    await put('a', 1);
    await put('b', 2);
    const sent: string[][] = [];
    await flush(async (events) => void sent.push(events.map((e) => e.id)));
    expect(sent).toEqual([['a', 'b']]);
    expect(await left()).toEqual([]);
  });

  it('quarantines one rejected event and still delivers the rest, including runId null', async () => {
    await put('a', 1);
    await put('bad', 2, 'gone');
    await put('obs', 3, null);
    const delivered: string[] = [];
    await flush(async (events) => {
      await rejectBad(events);
      delivered.push(...events.map((e) => e.id));
    });
    expect(delivered).toEqual(['a', 'obs']);
    expect(await left()).toEqual([]);
    expect(await fs.readdir(rejectedDir)).toEqual(['bad.json', 'bad.json.reason']);
    expect(await fs.readFile(path.join(rejectedDir, 'bad.json.reason'), 'utf8')).toContain(
      'Unknown run',
    );
    expect(reports).toHaveLength(1);
    expect(reports[0]).toContain('bad.json');
  });

  it.each([401, 403, 408, 429, 500, 502])('keeps every file on %i', async (status) => {
    await put('a', 1);
    await put('b', 2);
    await expect(
      flush(async () => {
        throw new ApiError('nope', status);
      }),
    ).rejects.toThrow('nope');
    expect(await left()).toEqual(['a.json', 'b.json']);
    await expect(fs.readdir(rejectedDir)).rejects.toThrow();
  });

  it("quarantines an event of another runner's run instead of blocking the queue (#67)", async () => {
    await put('a', 1);
    await put('foreign', 2, 'theirs');
    const delivered: string[] = [];
    await flush(async (events) => {
      if (events.some((e) => e.runId === 'theirs'))
        throw new ApiError(`API events: 403 ${foreignRunError}`, 403);
      delivered.push(...events.map((e) => e.id));
    });
    expect(delivered).toEqual(['a']);
    expect(await left()).toEqual([]);
    expect(await fs.readdir(rejectedDir)).toEqual(['foreign.json', 'foreign.json.reason']);
  });

  it('keeps files when the network fails', async () => {
    await put('a', 1);
    await expect(
      flush(async () => {
        throw new TypeError('fetch failed');
      }),
    ).rejects.toThrow('fetch failed');
    expect(await left()).toEqual(['a.json']);
  });

  it('keeps the rest if a transient error hits mid-way through the one-by-one retry', async () => {
    await put('a', 1);
    await put('b', 2);
    let calls = 0;
    await expect(
      flush(async (events) => {
        calls++;
        if (calls === 1) throw new ApiError('API events: 400', 400);
        if (events[0].id === 'b') throw new ApiError('down', 503);
      }),
    ).rejects.toThrow('down');
    expect(await left()).toEqual(['b.json']);
  });

  it('quarantines an unreadable file instead of blocking', async () => {
    await fs.writeFile(path.join(dir, 'torn.json'), '{"id":');
    await put('a', 1);
    const delivered: string[] = [];
    await flush(async (events) => void delivered.push(...events.map((e) => e.id)));
    expect(delivered).toEqual(['a']);
    expect(await fs.readdir(rejectedDir)).toContain('torn.json');
  });
});
