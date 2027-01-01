'use client';
import { useEffect, useState } from 'react';
import { pluginListName, type PluginMatch } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { useWorkspace } from '../shell/workspace';
import { pluginJob } from './plugin-job';

type Found = { plugins: PluginMatch[]; total: number; lists: string[] };

/** Searches every list the runner knows; `round` asks again after a list was added. */
function usePluginSearch(query: string, round: number) {
  const { request } = useWorkspace();
  const [found, setFound] = useState<Found | null>(null);
  const [failed, setFailed] = useState('');
  useEffect(() => {
    const stop = new AbortController();
    const timer = setTimeout(
      () =>
        pluginJob(request, { op: 'search', query }, stop.signal).then(
          (result) => {
            setFound(result);
            setFailed('');
          },
          (e: Error) => {
            if (!stop.signal.aborted) setFailed(e.message);
          },
        ),
      query ? 300 : 0,
    );
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [request, query, round]);
  return { found, failed };
}

/** First step of "Install plugin": find one, or add a list that has it. */
export function PluginSearch({
  query,
  onQuery,
  onChoose,
  onClose,
}: {
  query: string;
  onQuery: (query: string) => void;
  onChoose: (pluginId: string) => void;
  onClose: () => void;
}) {
  const [round, setRound] = useState(0);
  const { found, failed } = usePluginSearch(query.trim(), round);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Install plugin"
      description="Plugins add skills and tools to Claude agents."
    >
      <div className="dialog-body">
        <input
          type="search"
          aria-label="Search by name or what it does"
          placeholder="Search by name or what it does"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          autoFocus
        />
        {failed && (
          <p role="alert" className="error-text">
            {failed}
          </p>
        )}
        {!found && !failed && (
          <p role="status" className="text-sm text-muted">
            Looking in the plugin lists on the runner machine…
          </p>
        )}
        {found && <Matches found={found} onChoose={onChoose} />}
        <AddList lists={found?.lists ?? []} onAdded={() => setRound((n) => n + 1)} />
      </div>
    </Dialog>
  );
}

function Matches({ found, onChoose }: { found: Found; onChoose: (pluginId: string) => void }) {
  if (!found.plugins.length)
    return (
      <p className="text-sm text-muted">
        No plugin matches. It may be in a list you have not added yet.
      </p>
    );
  return (
    <div>
      <ul className="max-h-[45vh] divide-y divide-line overflow-y-auto rounded-md border border-line">
        {found.plugins.map((p) => (
          <li key={p.id} data-testid="plugin-match" className="flex items-center gap-3 px-3 py-2">
            <div className="min-w-0 flex-1">
              <span className="text-sm font-medium">{p.name}</span>{' '}
              <small className="text-xs text-muted">{pluginListName(p.marketplace)}</small>
              <p className="line-clamp-2 text-sm text-muted">{p.description}</p>
            </div>
            {p.installed ? (
              <span className="text-sm text-muted">Installed</span>
            ) : (
              <Button
                variant="outline"
                size="sm"
                aria-label={`Choose ${p.name} from ${pluginListName(p.marketplace)}`}
                onClick={() => onChoose(p.id)}
              >
                Choose
              </Button>
            )}
          </li>
        ))}
      </ul>
      {found.total > found.plugins.length && (
        <p className="mt-2 text-xs text-muted">
          The first {found.plugins.length} of {found.total}. Type more to narrow it down.
        </p>
      )}
    </div>
  );
}

function AddList({ lists, onAdded }: { lists: string[]; onAdded: () => void }) {
  const { request } = useWorkspace();
  const [source, setSource] = useState('');
  const [state, setState] = useState<{ busy?: boolean; error?: string; added?: string }>({});
  const add = async () => {
    setState({ busy: true });
    try {
      const { name } = await pluginJob(request, { op: 'add-list', source: source.trim() });
      setSource('');
      setState({ added: name });
      onAdded();
    } catch (e) {
      setState({ error: (e as Error).message });
    }
  };
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
      <p className="text-sm text-muted">
        {lists.length > 0 && `Showing ${lists.map(pluginListName).join(', ')}. `}
        Add another list from a Git repository:
      </p>
      <div className="flex gap-2">
        <input
          aria-label="Git repository of a plugin list"
          placeholder="owner/repository or https address"
          value={source}
          onChange={(e) => setSource(e.target.value)}
        />
        <Button variant="outline" disabled={state.busy || !source.trim()}>
          {state.busy ? 'Adding…' : 'Add list'}
        </Button>
      </div>
      {state.error && (
        <p role="alert" className="error-text">
          {state.error}
        </p>
      )}
      {state.added && (
        <p role="status" className="text-sm text-muted">
          Added {state.added}. Its plugins are in the search now.
        </p>
      )}
    </form>
  );
}
