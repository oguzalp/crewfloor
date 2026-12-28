import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIVE_DIFF_MS, liveDiff } from '../apps/runner/src/live-diff';

describe('live diff (#225)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const start = async (text = '') => {
    const folder = { text, fails: false, looks: 0 };
    const sent: string[] = [];
    const live = await liveDiff(
      async () => {
        folder.looks++;
        if (folder.fails) throw new Error('git broke');
        return { text: folder.text };
      },
      async (d) => void sent.push(d.text),
    );
    return { folder, sent, live };
  };

  it('sends the first change at once and later ones at a limited rate', async () => {
    const { folder, sent, live } = await start();
    folder.text = 'one';
    live.touch();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual(['one']);
    for (const text of ['two', 'three', 'four']) {
      folder.text = text;
      live.touch();
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(sent).toEqual(['one']);
    await vi.advanceTimersByTimeAsync(LIVE_DIFF_MS);
    expect(sent).toEqual(['one', 'four']);
    expect(folder.looks).toBe(3);
  });

  it('sends nothing while the changes stay as they were, also in a continued worktree', async () => {
    const { sent, live } = await start('from the run before');
    for (let i = 0; i < 3; i++) {
      live.touch();
      await vi.advanceTimersByTimeAsync(LIVE_DIFF_MS);
    }
    expect(sent).toEqual([]);
  });

  it('skips a failing diff and shows the change at the next look', async () => {
    const { folder, sent, live } = await start();
    Object.assign(folder, { text: 'one', fails: true });
    live.touch();
    await vi.advanceTimersByTimeAsync(0);
    folder.fails = false;
    live.touch();
    await vi.advanceTimersByTimeAsync(LIVE_DIFF_MS);
    expect(sent).toEqual(['one']);
  });

  it('looks again after a change during a look, and sends nothing once stopped', async () => {
    let text = '';
    let slow = 0;
    const sent: string[] = [];
    const live = await liveDiff(
      async () => {
        const seen = text;
        if (slow) await new Promise((r) => setTimeout(r, slow));
        return { text: seen };
      },
      async (d) => void sent.push(d.text),
      100,
    );
    slow = 50;
    text = 'one';
    live.touch();
    await vi.advanceTimersByTimeAsync(10);
    text = 'two';
    live.touch();
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent).toEqual(['one', 'two']);

    text = 'three';
    live.touch();
    await vi.advanceTimersByTimeAsync(10);
    const stopped = live.stop();
    await vi.advanceTimersByTimeAsync(1000);
    await stopped;
    live.touch();
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent).toEqual(['one', 'two']);
  });
});
