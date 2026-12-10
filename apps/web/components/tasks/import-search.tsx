'use client';
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Field } from '../shell/common';
import { useWorkspace } from '../shell/workspace';
import { Button } from '../ui/button';
import { ImportResults, type FoundTask } from './import-results';

type Page = { query: string; tasks: FoundTask[]; cursor: string | null };

/** Searches one tracker through the runner and imports what is ticked. Keyed by the tracker. */
export function ImportSearch({ sourceId }: { sourceId: string }) {
  const { request, snapshot, act, loading } = useWorkspace();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState<Page | null>(null);
  const [ticked, setTicked] = useState(new Set<string>());
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const imported = new Set(
    snapshot.tasks.filter((t) => t.sourceId === sourceId).map((t) => String(t.externalId)),
  );
  const search = async (text: string, cursor: string | null) => {
    setSearching(true);
    setError('');
    try {
      const reply = await request(`/task-sources/${sourceId}/search`, { query: text, cursor });
      const earlier = cursor ? (page?.tasks ?? []) : [];
      if (!cursor) setTicked(new Set());
      setPage({ query: text, tasks: [...earlier, ...reply.tasks], cursor: reply.cursor ?? null });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSearching(false);
    }
  };
  const toggle = (id: string) => {
    const next = new Set(ticked);
    if (!next.delete(id)) next.add(id);
    setTicked(next);
  };
  const add = () =>
    act(
      async () => {
        await request(`/task-sources/${sourceId}/import`, { externalIds: [...ticked] });
        setTicked(new Set());
      },
      `Importing ${ticked.size} item${ticked.size === 1 ? '' : 's'}`,
    );
  return (
    <>
      <form
        className="dialog-form"
        onSubmit={(e) => {
          e.preventDefault();
          void search(query, null);
        }}
      >
        <Field label="Search" hint="Leave empty to list everything.">
          <input value={query} maxLength={200} onChange={(e) => setQuery(e.target.value)} />
        </Field>
        <Button variant="outline" disabled={searching}>
          Search
        </Button>
      </form>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {page && (
        <ImportResults tasks={page.tasks} imported={imported} ticked={ticked} onToggle={toggle} />
      )}
      {searching && (
        <small role="status">
          <Loader2 size={13} className="spin" /> Asking the runner…
        </small>
      )}
      {page?.cursor && !searching && (
        <Button variant="ghost" onClick={() => void search(page.query, page.cursor)}>
          Load more
        </Button>
      )}
      {page && (
        <Button disabled={!ticked.size || ticked.size > 100 || loading} onClick={() => void add()}>
          Import {ticked.size || ''} selected
        </Button>
      )}
      {ticked.size > 100 && <small>Import at most 100 at a time.</small>}
    </>
  );
}
