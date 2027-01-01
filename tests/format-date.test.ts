import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { formatDate, formatDateTime, formatTime } from '../apps/web/lib/format-date';

describe('format-date', () => {
  const zone = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'UTC';
  });
  afterAll(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  const iso = '2026-12-29T14:05:09Z';

  it('writes the month as a word', () => {
    expect(formatDate(iso)).toBe('29 Dec 2026');
    expect(formatDate('2026-01-02T10:00:00Z')).toBe('2 Jan 2026');
  });

  it('writes the time on a 24-hour clock', () => {
    expect(formatTime(iso)).toBe('14:05:09');
    expect(formatTime('2026-12-29T00:03:00Z')).toBe('00:03:00');
  });

  it('joins date and time', () => {
    expect(formatDateTime(iso)).toBe('29 Dec 2026, 14:05:09');
  });

  it('takes a Date or a number', () => {
    expect(formatDate(new Date(iso))).toBe('29 Dec 2026');
    expect(formatDate(Date.parse(iso))).toBe('29 Dec 2026');
  });

  it('keeps the time zone of the process', () => {
    process.env.TZ = 'Asia/Tokyo';
    expect(formatDateTime(iso)).toBe('29 Dec 2026, 23:05:09');
    process.env.TZ = 'UTC';
  });
});
