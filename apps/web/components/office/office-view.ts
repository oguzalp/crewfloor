import { useState } from 'react';

const KEY = 'am-office-view';
export type OfficeView = '3d' | 'list';

/** "3D / List" on the Office screen; a per-browser choice, List by default for reduced motion. */
export function useOfficeView() {
  // The shell renders screens only after sign-in on the client, so localStorage is available here.
  const [view, setView] = useState<OfficeView>(() => {
    const saved = localStorage.getItem(KEY);
    if (saved === '3d' || saved === 'list') return saved;
    return matchMedia('(prefers-reduced-motion: reduce)').matches ? 'list' : '3d';
  });
  const update = (next: OfficeView) => {
    setView(next);
    localStorage.setItem(KEY, next);
  };
  return [view, update] as const;
}
