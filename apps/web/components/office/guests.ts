import { terminal } from '@crewfloor/shared';
import { guestSpots, type Point } from './layout';
import type { OfficeState } from './state';

type Row = Record<string, any>;
export type OfficeGuest = {
  id: string;
  label: string;
  pos: Point;
  /** From the session's hook status, so a running external session reads as working (#281). */
  state: OfficeState;
  /** Detail after the state in the pill, e.g. the tool in use. */
  note: string;
};

// Guests idle at a prompt send few hooks; five minutes keeps them from flickering away.
const GUEST_MS = 5 * 60_000;
const providers: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  cursor: 'Cursor',
};

/** `running` + latest activity "Using Bash" → tool · Bash; other hook statuses map one to one. */
export function guestState(session: Row): Pick<OfficeGuest, 'state' | 'note'> {
  const activity = typeof session.data?.activity === 'string' ? session.data.activity : '';
  switch (session.status) {
    case 'running': {
      const tool = /^Using (.+)$/.exec(activity)?.[1];
      return tool ? { state: 'tool', note: tool } : { state: 'working', note: '' };
    }
    case 'waiting_approval':
      return { state: 'waiting', note: 'in provider' };
    case 'failed':
      return { state: 'error', note: '' };
    default:
      return { state: 'idle', note: '' };
  }
}

/** Fresh, top-level external sessions in the Lounge while "Show as guests" is on. */
export function guestsOf(sessions: Row[], now: number, showGuests: boolean): OfficeGuest[] {
  if (!showGuests) return [];
  return sessions
    .filter(
      (s) =>
        !s.managed &&
        !s.parentId &&
        s.evidence !== 'history' &&
        !terminal(s.status) &&
        now - new Date(s.lastSeen).getTime() < GUEST_MS,
    )
    .slice(0, guestSpots.length)
    .map((s, i) => {
      const folder = s.path ? String(s.path).split('/').filter(Boolean).pop() : '';
      const provider = providers[s.provider] ?? s.provider;
      const label = folder ? `${provider} · ${folder}` : s.title;
      return { id: s.id, label, pos: guestSpots[i], ...guestState(s) };
    });
}
