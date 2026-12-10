import { describe, it, expect } from 'vitest';
import { goalContextLine, goalSchema, goalUpdateSchema } from '../packages/shared/src/index';

describe('goal schemas', () => {
  it('defaults a new goal to active without a target date', () => {
    expect(goalSchema.parse({ title: 'Ship' })).toEqual({
      title: 'Ship',
      description: '',
      targetDate: null,
      status: 'active',
    });
  });
  it('refuses unknown statuses and non-dates', () => {
    expect(goalSchema.safeParse({ title: 'x', status: 'paused' }).success).toBe(false);
    expect(goalSchema.safeParse({ title: 'x', targetDate: 'soon' }).success).toBe(false);
  });
  it('an update changes only the fields it names', () => {
    expect(goalUpdateSchema.parse({ status: 'done' })).toEqual({ status: 'done' });
  });
});

describe('goalContextLine', () => {
  it('puts title and description on one line', () => {
    expect(goalContextLine({ title: 'Ship', description: ' Win\n\nusers ' })).toBe(
      'Goal: Ship (Win users)',
    );
  });
  it('omits an empty description', () => {
    expect(goalContextLine({ title: 'Ship', description: '' })).toBe('Goal: Ship');
  });
});
