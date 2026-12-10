import { useState } from 'react';

const KEY = 'am-office-guests';

/** "Show as guests": external sessions as guests in the Lounge; a per-browser preference, off by default. */
export function useShowGuests() {
  // The shell renders screens only after sign-in on the client, so localStorage is available here.
  const [show, setShow] = useState(() => localStorage.getItem(KEY) === '1');
  const update = (next: boolean) => {
    setShow(next);
    localStorage.setItem(KEY, next ? '1' : '0');
  };
  return [show, update] as const;
}
