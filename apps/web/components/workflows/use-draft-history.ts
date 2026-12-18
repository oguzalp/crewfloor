import { useCallback, useState } from 'react';

const LIMIT = 50;
type History<T> = { past: T[]; present: T; future: T[] };

/** #133: a draft with undo and redo, keeping the last 50 states. */
export function useDraftHistory<T>(initial: T) {
  const [h, setH] = useState<History<T>>({ past: [], present: initial, future: [] });
  const set = useCallback(
    (next: T | ((current: T) => T)) =>
      setH(({ past, present }) => {
        const value = typeof next === 'function' ? (next as (c: T) => T)(present) : next;
        return value === present
          ? { past, present, future: [] }
          : { past: [...past, present].slice(-LIMIT), present: value, future: [] };
      }),
    [],
  );
  const undo = useCallback(
    () =>
      setH(({ past, present, future }) =>
        past.length
          ? {
              past: past.slice(0, -1),
              present: past[past.length - 1]!,
              future: [present, ...future],
            }
          : { past, present, future },
      ),
    [],
  );
  const redo = useCallback(
    () =>
      setH(({ past, present, future }) =>
        future.length
          ? { past: [...past, present], present: future[0]!, future: future.slice(1) }
          : { past, present, future },
      ),
    [],
  );
  const reset = useCallback((value: T) => setH({ past: [], present: value, future: [] }), []);
  return {
    draft: h.present,
    set,
    undo,
    redo,
    reset,
    canUndo: h.past.length > 0,
    canRedo: h.future.length > 0,
  };
}
