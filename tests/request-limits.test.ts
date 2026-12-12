import { describe, expect, it, vi } from 'vitest';
import { attemptLimiter } from '../apps/api/src/auth';
import { hookThrottled, streamRegistry } from '../apps/api/src/request-limits';

describe('hookThrottled (#54)', () => {
  it('limits per address and per source, before any database work', () => {
    const limits = { ip: attemptLimiter(3, 60_000), source: attemptLimiter(4, 60_000) };
    const results = [1, 2, 3, 4].map(() => hookThrottled('1.2.3.4', 'src-a', limits));
    expect(results).toEqual([false, false, false, true]);
    // Another address still gets through until the source itself is over its limit.
    expect(hookThrottled('5.6.7.8', 'src-a', limits)).toBe(false);
    expect(hookThrottled('5.6.7.8', 'src-a', limits)).toBe(true);
    expect(hookThrottled('5.6.7.8', 'src-b', limits)).toBe(false);
  });
});

describe('streamRegistry (#54)', () => {
  it('closes the oldest stream of a session past its cap', () => {
    const streams = streamRegistry(2, 10);
    const closes = [vi.fn(), vi.fn(), vi.fn()];
    const releases = closes.map((close) => streams.admit('s1', close));
    expect(closes[0]).toHaveBeenCalledOnce();
    expect(closes[1]).not.toHaveBeenCalled();
    expect(streams.size()).toBe(2);
    releases[0]!(); // the evicted stream's own close event: no double count
    expect(streams.size()).toBe(2);
    releases[1]!();
    releases[2]!();
    expect(streams.size()).toBe(0);
  });

  it('refuses a new stream at the total, per session caps aside', () => {
    const streams = streamRegistry(5, 2);
    expect(streams.admit('a', () => {})).toBeTypeOf('function');
    const release = streams.admit('b', () => {});
    expect(streams.admit('c', () => {})).toBeUndefined();
    release!();
    expect(streams.admit('c', () => {})).toBeTypeOf('function');
  });
});
