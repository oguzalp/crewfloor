import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { connectEventStream } from '../apps/web/components/shell/lib/event-stream';

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onopen: ((ev: unknown) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: string; lastEventId: string }) => void) | null = null;
  readyState = 0;
  closed = false;
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
  emit(cursor: number, data: object) {
    this.onmessage?.({ data: JSON.stringify(data), lastEventId: String(cursor) });
  }
  fail() {
    this.readyState = 2; // CLOSED
    this.onerror?.({});
  }
  close() {
    this.closed = true;
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeEventSource.instances = [];
});
afterEach(() => {
  vi.useRealTimers();
});

function ctor() {
  return FakeEventSource as unknown as new (url: string) => any;
}

describe('connectEventStream', () => {
  it('delivers events and tracks lastCursor', () => {
    const events: object[] = [];
    connectEventStream({
      url: '/api/v1/events',
      onEvent: (e) => events.push(e),
      onStatus: () => {},
      EventSourceImpl: ctor(),
    });
    const source = FakeEventSource.instances[0];
    source.emit(1, { type: 'status' });
    source.emit(2, { type: 'tool' });
    expect(events).toHaveLength(2);
  });

  it('drops duplicate or older cursors', () => {
    const events: object[] = [];
    connectEventStream({
      url: '/api/v1/events',
      onEvent: (e) => events.push(e),
      onStatus: () => {},
      EventSourceImpl: ctor(),
    });
    const source = FakeEventSource.instances[0];
    source.emit(5, { n: 1 });
    source.emit(5, { n: 2 });
    source.emit(3, { n: 3 });
    expect(events).toEqual([{ n: 1 }]);
  });

  it('reconnects with ?after=<cursor> and backoff on CLOSED', () => {
    const statuses: string[] = [];
    connectEventStream({
      url: '/api/v1/events',
      onEvent: () => {},
      onStatus: (s) => statuses.push(s),
      EventSourceImpl: ctor(),
      random: () => 0,
    });
    const first = FakeEventSource.instances[0];
    first.emit(7, { n: 1 });
    first.fail();
    expect(statuses).toContain('reconnecting');
    vi.advanceTimersByTime(999);
    expect(FakeEventSource.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(FakeEventSource.instances[1].url).toBe('/api/v1/events?after=7');
    FakeEventSource.instances[1].onopen?.({});
    expect(statuses).toEqual(['reconnecting', 'live']);
  });

  it('close() cancels a pending retry', () => {
    const close = connectEventStream({
      url: '/api/v1/events',
      onEvent: () => {},
      onStatus: () => {},
      EventSourceImpl: ctor(),
    });
    FakeEventSource.instances[0].fail();
    close();
    vi.advanceTimersByTime(10000);
    expect(FakeEventSource.instances).toHaveLength(1);
  });

  it('status goes live -> reconnecting -> live', () => {
    const statuses: string[] = [];
    connectEventStream({
      url: '/api/v1/events',
      onEvent: () => {},
      onStatus: (s) => statuses.push(s),
      EventSourceImpl: ctor(),
    });
    FakeEventSource.instances[0].onopen?.({});
    FakeEventSource.instances[0].fail();
    vi.advanceTimersByTime(1000);
    FakeEventSource.instances[1].onopen?.({});
    expect(statuses).toEqual(['live', 'reconnecting', 'live']);
  });

  it('uses initialQuery only on the first connect', () => {
    connectEventStream({
      url: '/api/v1/events',
      onEvent: () => {},
      onStatus: () => {},
      EventSourceImpl: ctor(),
      initialQuery: 'tail=50',
    });
    expect(FakeEventSource.instances[0].url).toBe('/api/v1/events?tail=50');
    FakeEventSource.instances[0].emit(9, {});
    FakeEventSource.instances[0].fail();
    vi.advanceTimersByTime(1000);
    expect(FakeEventSource.instances[1].url).toBe('/api/v1/events?after=9');
  });

  it('retries the initialQuery, not after=0, on a cold failure before any message', () => {
    connectEventStream({
      url: '/api/v1/events',
      onEvent: () => {},
      onStatus: () => {},
      EventSourceImpl: ctor(),
      initialQuery: 'tail=200',
    });
    FakeEventSource.instances[0].fail();
    vi.advanceTimersByTime(1000);
    expect(FakeEventSource.instances[1].url).toBe('/api/v1/events?tail=200');
  });

  it('skips an unreadable frame and keeps delivering (#51)', () => {
    const seen: unknown[] = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    connectEventStream({
      url: '/api/v1/events',
      onEvent: (e) => seen.push(e),
      onStatus: () => {},
      EventSourceImpl: ctor(),
    });
    const source = FakeEventSource.instances[0];
    source.onmessage?.({ data: '{not json', lastEventId: '4' });
    source.emit(5, { n: 5 });
    expect(seen).toEqual([{ n: 5 }]);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it('reports reconnecting while the browser retries in CONNECTING (#51)', () => {
    const statuses: string[] = [];
    connectEventStream({
      url: '/api/v1/events',
      onEvent: () => {},
      onStatus: (s) => statuses.push(s),
      EventSourceImpl: ctor(),
    });
    const source = FakeEventSource.instances[0];
    source.onopen?.({});
    source.readyState = 0;
    source.onerror?.({});
    expect(statuses).toEqual(['live', 'reconnecting']);
    expect(FakeEventSource.instances).toHaveLength(1);
  });

  it('grows the backoff across short-lived opens, resets after a stable one, adds jitter (#51)', () => {
    connectEventStream({
      url: '/api/v1/events',
      onEvent: () => {},
      onStatus: () => {},
      EventSourceImpl: ctor(),
      random: () => 0.5,
    });
    const last = () => FakeEventSource.instances[FakeEventSource.instances.length - 1];
    last().fail();
    vi.advanceTimersByTime(875); // 1000 less 12.5% jitter
    expect(FakeEventSource.instances).toHaveLength(2);
    last().onopen?.({});
    last().fail(); // open for 0 ms: not stable, so the next wait is longer
    vi.advanceTimersByTime(1749);
    expect(FakeEventSource.instances).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(FakeEventSource.instances).toHaveLength(3);
    last().onopen?.({});
    vi.advanceTimersByTime(30000);
    last().fail(); // stable: start over at 1 s
    vi.advanceTimersByTime(875);
    expect(FakeEventSource.instances).toHaveLength(4);
  });
});
