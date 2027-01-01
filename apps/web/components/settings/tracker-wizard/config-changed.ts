import { draftFromSource, toConfig, type Draft } from './draft';

type Row = Record<string, any>;

// JSONB does not keep key order, and every list here is a set.
const stable = (value: unknown): unknown => {
  if (Array.isArray(value)) return [...value].sort();
  if (!value || typeof value !== 'object') return value;
  return Object.entries(value)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => [k, stable(v)]);
};
/** False for an untouched filter, which is then left out of a save: a new one restarts the import. */
export const configChanged = (source: Row, draft: Draft) =>
  JSON.stringify(stable(toConfig(draft))) !==
  JSON.stringify(stable(toConfig(draftFromSource(source))));
