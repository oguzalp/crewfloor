import type { CatalogModel, ModelCatalogView } from '@crewfloor/shared';
import { relative } from '../shell/lib/format';

/** Every search word must appear in the id or the name, ignoring case. */
export function matchModel(m: Pick<CatalogModel, 'id' | 'name'>, search: string) {
  const text = `${m.id} ${m.name ?? ''}`.toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word));
}

/**
 * The two groups of the picker (#204): My models, then the provider's other models once something
 * is typed. Until the workspace has a model from this list, all of them show.
 */
export function groupModels(view: ModelCatalogView | null, search: string) {
  const models = view?.models ?? [];
  const mine = models.filter((m) => view?.mine.includes(m.id));
  const matches = (list: CatalogModel[]) => list.filter((m) => matchModel(m, search));
  const rest = models.filter((m) => !mine.includes(m));
  return {
    mine: matches(mine),
    rest: search.trim() || !mine.length ? matches(rest).slice(0, 200) : [],
    /** How many more a search would look through; shown while nothing is typed. */
    hidden: search.trim() || !mine.length ? 0 : rest.length,
  };
}

const tokens = (n: number) =>
  n >= 1_000_000
    ? `${+(n / 1_000_000).toFixed(1)}M`
    : n >= 1000
      ? `${Math.round(n / 1000)}K`
      : String(n);
const dollars = (n: number) => `$${+n.toFixed(n < 1 ? 3 : 2)}`;

/** The second line of an entry: context and price per million tokens, as the provider lists them. */
export function modelMeta(
  m: Pick<CatalogModel, 'isDefault' | 'contextLength' | 'inputPrice' | 'outputPrice'>,
) {
  const parts: string[] = [];
  if (m.isDefault) parts.push('Default');
  if (m.contextLength) parts.push(`${tokens(m.contextLength)} context`);
  if (m.inputPrice !== null && m.outputPrice !== null)
    parts.push(
      m.inputPrice === 0 && m.outputPrice === 0
        ? 'Free'
        : `${dollars(m.inputPrice)} / ${dollars(m.outputPrice)} per M`,
    );
  return parts.join(' · ');
}

/** What the picker's footer says about where the list came from. */
export function catalogNote(view: ModelCatalogView | null): string {
  if (!view) return 'Loading models…';
  if (view.refreshing) return 'Loading models from the provider…';
  const failed = view.lastError ? `Last refresh failed: ${view.lastError}` : '';
  if (view.source === 'live' && view.fetchedAt)
    return [`Provider list, updated ${relative(view.fetchedAt).toLowerCase()}`, failed]
      .filter(Boolean)
      .join('. ');
  if (!view.refreshable) return 'Built-in list: this sign-in has no model list to load.';
  return failed ? `Showing the built-in list. ${failed}` : 'Showing the built-in list.';
}

/** True when a saved id is not in the provider's current list: shown as a warning, never blocking. */
export function missingFromList(value: string, view: ModelCatalogView | null) {
  return !!value && view?.source === 'live' && !view.models.some((m) => m.id === value);
}
