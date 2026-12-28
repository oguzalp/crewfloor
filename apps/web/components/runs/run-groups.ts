type Row = Record<string, any>;

const groups: { name: string; match: (status: string) => boolean }[] = [
  { name: 'Needs you', match: (s) => s === 'waiting_approval' },
  { name: 'Working', match: (s) => s === 'running' || s === 'dispatching' },
  { name: 'Queued', match: (s) => s === 'queued' },
  { name: 'Finished', match: () => true },
];

/** Splits runs by what they need from the person, keeping their order; empty groups are left out. */
export function groupRuns<T extends Row>(runs: T[]) {
  const of = (run: T) => groups.find((g) => g.match(run.status))!.name;
  return groups
    .map(({ name }) => ({ name, runs: runs.filter((r) => of(r) === name) }))
    .filter((g) => g.runs.length);
}
