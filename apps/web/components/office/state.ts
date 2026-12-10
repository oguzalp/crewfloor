/** Office figure states; `budget` is "waiting (budget)", `waiting` is "waiting (approval)". */
export type OfficeState =
  'idle' | 'working' | 'tool' | 'waiting' | 'budget' | 'done' | 'error' | 'paused';

type Active = Exclude<OfficeState, 'idle'>;
export type StateFacts = Partial<Record<Active, boolean>>;

// Highest first: a paused agent is slate whatever its run does; done only shows when nothing else does.
const precedence: Active[] = ['paused', 'budget', 'waiting', 'error', 'tool', 'working', 'done'];

/** The state to show when several facts hold at once. */
export const resolveState = (facts: StateFacts): OfficeState =>
  precedence.find((state) => facts[state]) ?? 'idle';

/** Pill text and the CSS colour tokens for each state (tokens.css `--status-*`, `-text` for type). */
export const stateStyle: Record<OfficeState, { label: string; color: string; text: string }> = {
  idle: { label: 'Idle', color: 'var(--status-idle)', text: 'var(--status-idle-text)' },
  working: { label: 'Working', color: 'var(--status-working)', text: 'var(--status-working-text)' },
  tool: { label: 'Tool', color: 'var(--status-tool)', text: 'var(--status-tool-text)' },
  waiting: {
    label: 'Awaiting approval',
    color: 'var(--status-waiting)',
    text: 'var(--status-waiting-text)',
  },
  budget: {
    label: 'Budget limit',
    color: 'var(--status-stopped)',
    text: 'var(--status-stopped-text)',
  },
  done: { label: 'Done', color: 'var(--status-done)', text: 'var(--status-done-text)' },
  error: { label: 'Error', color: 'var(--status-stopped)', text: 'var(--status-stopped-text)' },
  paused: { label: 'Paused', color: 'var(--status-paused)', text: 'var(--status-paused-text)' },
};
