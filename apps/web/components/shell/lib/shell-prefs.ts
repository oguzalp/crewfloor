'use client';
import { usePathname } from 'next/navigation';
import { useSyncExternalStore } from 'react';

/**
 * Per-browser layout preferences (#189): whether the left rail shows labels
 * whether the right side panel is shown, and the Agents org chart view. Stored in localStorage; storage
 * can throw (blocked site data), in which case the defaults apply.
 */
export type ShellPrefs = {
  railExpanded: boolean;
  panelOpen: boolean;
  /** Chat keeps its own choice and starts with the panel hidden: the thread needs the width. */
  chatPanelOpen: boolean;
  orgView: 'tree' | 'departments';
  /** #226: how the Tasks page shows its tasks. */
  tasksView: 'board' | 'list' | 'goals';
  /** The tab the Skills & Plugins page shows. */
  skillsView: 'library' | 'discovered' | 'plugins';
  /** Widths in px the user dragged drawers and the side panel to (#130), by resize key. */
  widths: Record<string, number>;
};
const KEY = 'crewfloor-shell';
const DEFAULTS: ShellPrefs = {
  railExpanded: false,
  panelOpen: true,
  chatPanelOpen: false,
  orgView: 'tree',
  tasksView: 'board',
  skillsView: 'library',
  widths: {},
};

let current: ShellPrefs | null = null;
const listeners = new Set<() => void>();

function read(): ShellPrefs {
  if (current) return current;
  try {
    const saved = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
    if (typeof saved.widths !== 'object' || saved.widths === null) saved.widths = {};
    current = saved;
  } catch {
    current = DEFAULTS;
  }
  return current!;
}

export function setShellPref(patch: Partial<ShellPrefs>) {
  const next = { ...read(), ...patch };
  const prev = read();
  if ((Object.keys(next) as (keyof ShellPrefs)[]).every((k) => next[k] === prev[k])) return;
  current = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage blocked: the change still applies until reload.
  }
  listeners.forEach((l) => l());
}

export function useShellPrefs(): ShellPrefs {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    read,
    () => DEFAULTS,
  );
}

/** Saves the width for `key`; null forgets it so the default width applies again. */
export function setSavedWidth(key: string, width: number | null) {
  const widths = { ...read().widths };
  if (width === null) delete widths[key];
  else widths[key] = width;
  setShellPref({ widths });
}

const panelKey = (pathname: string | null) =>
  pathname?.startsWith('/chat') ? 'chatPanelOpen' : 'panelOpen';

/** #223: a run's page shows the side panel itself, with the run's tabs in it. */
export const useOnRunPage = () => /^\/runs\/[^/]+/.test(usePathname() ?? '');

/** Shows or hides the side panel for the page at `pathname` (default: the current page). */
export function setPanelOpen(open: boolean, pathname = window.location.pathname) {
  setShellPref({ [panelKey(pathname)]: open });
}

/** Whether the side panel is shown on the current page. */
export function usePanelOpen(): boolean {
  const prefs = useShellPrefs();
  return prefs[panelKey(usePathname())];
}
