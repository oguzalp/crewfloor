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
});
