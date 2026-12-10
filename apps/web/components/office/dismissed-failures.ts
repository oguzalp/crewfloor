import { useMemo, useState } from 'react';

const KEY = 'am-office-dismissed-failures';
// Only a desk's latest failed run shows a ring, so older ids can be forgotten.
const LIMIT = 100;

function read(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    // A corrupt value only means no ring has been dismissed yet.
    return [];
  }
}

/** Failed runs whose red desk ring the user dismissed; kept in this browser only. */
export function useDismissedFailures() {
  // The shell renders screens only after sign-in on the client, so localStorage is available here.
  const [ids, setIds] = useState(read);
  const dismissed = useMemo(() => new Set(ids), [ids]);
  const dismiss = (runId: string) => {
    const next = [...ids.filter((id) => id !== runId), runId].slice(-LIMIT);
    setIds(next);
    localStorage.setItem(KEY, JSON.stringify(next));
  };
  return [dismissed, dismiss] as const;
}
