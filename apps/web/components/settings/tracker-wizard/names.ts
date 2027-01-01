import type { DiscoveredItem } from '@crewfloor/shared';
import { named, namedStatuses, type Names } from './draft';

/** Linear's `started` type covers progress, review and blocked, so the last two go by name. */
export function linearNames(states: DiscoveredItem[]): Names {
  const started = states.filter((x) => x.extra?.type === 'started').map((x) => x.id);
  const review = started.find((x) => /review/i.test(x));
  const blocked = started.find((x) => /block/i.test(x));
  const progress = started.find((x) => x !== review && x !== blocked);
  return named({ in_progress: progress, review, blocked });
}

type NamedStatus = (typeof namedStatuses)[number];
const status = (words: string) => new RegExp(`^(status[\\s:/_-]*)?(${words})$`, 'i');
// `suggest` is a label GitHub creates the first time a task gets that status.
const githubStatus: Record<NamedStatus, { find: RegExp; suggest: string }> = {
  in_progress: { find: status('in[\\s_-]*progress|doing|wip'), suggest: 'in progress' },
  review: { find: status('((in|needs|under)[\\s_-]*)?review'), suggest: 'in review' },
  blocked: { find: status('blocked'), suggest: 'blocked' },
};

/**
 * The repository's own label for each status, else the one to create; none that is a filter label.
 * With GitHub's issue statuses (`native`) only blocked, which GitHub does not have, needs a label.
 */
export function githubNames(labels: DiscoveredItem[], filters: string[], native: boolean): Names {
  const used = new Set(filters.map((x) => x.toLowerCase()));
  const free = labels.map((x) => x.id).filter((x) => !used.has(x.toLowerCase()));
  return named(
    Object.fromEntries(
      namedStatuses.map((s) => {
        if (native && s !== 'blocked') return [s, ''];
        const { find, suggest } = githubStatus[s];
        return [s, free.find((x) => find.test(x)) ?? (used.has(suggest) ? '' : suggest)];
      }),
    ),
  );
}

/** The repository's labels plus the suggested ones it does not have yet, marked as new. */
export function githubLabelChoices(labels: DiscoveredItem[], filters: string[]) {
  const taken = new Set([...labels.map((x) => x.id), ...filters].map((x) => x.toLowerCase()));
  const missing = namedStatuses.map((s) => githubStatus[s].suggest).filter((x) => !taken.has(x));
  return [
    ...missing.map((x) => ({ id: x, name: `${x} (new label)` })),
    ...labels.filter((x) => !filters.includes(x.id)),
  ];
}
