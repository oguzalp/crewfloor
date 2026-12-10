import { describe, it, expect } from 'vitest';
import { lineDiff } from '../apps/web/lib/line-diff';

const render = (before: string, after: string) =>
  lineDiff(before, after).map((l) => l.kind + l.text);

describe('lineDiff', () => {
  it('marks identical text as unchanged', () => {
    expect(render('a\nb', 'a\nb')).toEqual([' a', ' b']);
  });
  it('shows a pure addition', () => {
    expect(render('a', 'a\nb')).toEqual([' a', '+b']);
  });
  it('shows a pure removal', () => {
    expect(render('a\nb', 'b')).toEqual(['-a', ' b']);
  });
  it('shows a change in the middle as remove then add', () => {
    expect(render('a\nb\nc', 'a\nB\nc')).toEqual([' a', '-b', '+B', ' c']);
  });
});
