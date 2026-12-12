import { describe, expect, it, vi } from 'vitest';
import { singleFlight } from '../apps/web/components/shell/lib/single-flight';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe('singleFlight (#52)', () => {
  it('keeps one call in flight and folds overlapping calls into one follow-up', async () => {
    const calls: ReturnType<typeof deferred>[] = [];
    const run = singleFlight(() => {
      const d = deferred();
      calls.push(d);
      return d.promise;
    });
    const first = run();
    const second = run();
    const third = run();
    expect(calls).toHaveLength(1);
    expect(second).toBe(third);
    calls[0].resolve();
    await first;
    await Promise.resolve();
    expect(calls).toHaveLength(2);
    calls[1].resolve();
    await second;
    expect(calls).toHaveLength(2);
    // Idle again: the next call starts at once.
    void run();
    expect(calls).toHaveLength(3);
    calls[2].resolve();
  });

  it('still runs the follow-up when the call in flight fails', async () => {
    let n = 0;
    const run = singleFlight(async () => {
      n += 1;
      if (n === 1) throw new Error('boom');
    });
    const first = run();
    const second = run();
    await expect(first).rejects.toThrow('boom');
    await second;
    expect(n).toBe(2);
  });
});

describe('createStateRefresh (#52)', () => {
  it('passes a signal, applies the snapshot and stays quiet once unmounted', async () => {
    const { createStateRefresh } = await import('../apps/web/components/shell/use-state-refresh');
    const signals: AbortSignal[] = [];
    vi.stubGlobal('crypto', { randomUUID: () => 'id' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        signals.push(init.signal!);
        return new Response(JSON.stringify({ agents: [] }), { status: 200 });
      }),
    );
    const sinks = { setSnapshot: vi.fn(), setAuth: vi.fn(), setError: vi.fn() };
    const reader = createStateRefresh(sinks);
    const unmount = reader.mount();
    await reader.refresh();
    expect(signals[0]).toBeInstanceOf(AbortSignal);
    expect(sinks.setSnapshot).toHaveBeenCalledWith({ agents: [] });
    unmount();
    await reader.refresh();
    expect(signals).toHaveLength(1);
    expect(sinks.setError).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
