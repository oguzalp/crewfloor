'use client';
import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Bot, Play } from 'lucide-react';
import { Button } from '../ui/button';
import { ResizeHandle, useSavedWidth } from '../ui/resize-handle';
import { runListBounds } from '../ui/resize-width';
import { Segmented } from '../ui/segmented';
import { Empty, SearchBox, matching } from '../shell/common';
import { ended } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { RunList } from './run-list';
import { RunListContext } from './run-list-context';
import { RunListSelect } from './run-list-select';
import { mergeRuns, useRunsPage } from './use-runs-page';

const views = [
  { value: 'current', label: 'Current' },
  { value: 'archived', label: 'Archived' },
] as const;

/** The run list on the left and the open run beside it (#223). */
export function RunsScreen({ children }: { children: ReactNode }) {
  const { snapshot, openLaunch, selectedProject } = useWorkspace();
  const [view, setView] = useState<'current' | 'archived'>('current');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<Set<string> | null>(null);
  // Counts up when a run was archived or restored, so that the server pages load again.
  const [version, setVersion] = useState(0);
  // In smaller windows the list folds away beside an open run; this shows it over the run.
  const [listOpen, setListOpen] = useState(false);
  const { id = null } = useParams<{ id?: string }>();
  // Chat's Runs button opens this list filtered to one conversation.
  const conversation = useSearchParams().get('conversation');
  const archived = view === 'archived';
  const width = useSavedWidth('run-list');
  // Server pages past the snapshot's newest 200, for this project / conversation / archive view.
  const page = useRunsPage({
    archived,
    projectId: selectedProject,
    conversationId: conversation,
    version,
  });
  const reload = () => setVersion((v) => v + 1);
  useEffect(() => {
    if (!listOpen) return;
    const close = (e: KeyboardEvent) => e.key === 'Escape' && setListOpen(false);
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [listOpen]);
  const runs = matching(
    (archived ? (page.runs ?? []) : mergeRuns(snapshot.runs, page.runs)).filter(
      (r) =>
        (!selectedProject || r.projectId === selectedProject) &&
        (!conversation || r.conversationId === conversation),
    ),
    query,
  );
  const finished = runs.filter((r) => ended(r.status)).map((r) => r.id as string);
  // A run can leave the list (a search, another project) while it is picked.
  const chosen = picked && new Set(finished.filter((x) => picked.has(x)));
  const pick = (run: string) => {
    const next = new Set(chosen);
    if (!next.delete(run)) next.add(run);
    setPicked(next);
  };

  return (
    <div className="runs-page" data-run={id ? 'open' : undefined}>
      <section
        aria-label="Run list"
        className="runs-list"
        data-open={listOpen || undefined}
        style={width ? { width } : undefined}
      >
        <ResizeHandle
          resizeKey="run-list"
          label="Resize run list"
          bounds={runListBounds}
          edge="right"
        />
        <div className="runs-list-head">
          <h1 className="mr-auto text-xl font-medium">Runs</h1>
          {!archived && (
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={!!picked}
              onClick={() => setPicked(picked ? null : new Set())}
            >
              {picked ? 'Cancel' : 'Select'}
            </Button>
          )}
          <Button size="sm" onClick={() => openLaunch()}>
            <Play size={14} /> Launch agent
          </Button>
        </div>
        <SearchBox value={query} onChange={setQuery} placeholder="Search runs…" />
        <Segmented
          label="Run filters"
          options={views}
          value={view}
          onChange={(next) => {
            setView(next);
            setPicked(null);
          }}
        />
        {conversation && (
          <Link href="/runs" className="text-sm text-accent">
            One conversation · Show all runs
          </Link>
        )}
        <div className="runs-list-rows">
          <RunList
            runs={runs}
            current={id}
            href={(run) => `/runs/${run}${conversation ? `?conversation=${conversation}` : ''}`}
            onOpen={() => setListOpen(false)}
            picked={chosen}
            onPick={pick}
          />
          {!runs.length && (snapshot.runs.length > 0 || archived) && (
            <p className="no-results">
              {archived && !query ? 'No archived runs' : 'No matching runs'}
            </p>
          )}
          {!snapshot.runs.length && !archived && (
            <Empty
              icon={Bot}
              title="Your next teammate is one prompt away"
              description="Launch Codex or Claude in a registered project to start tracking real work."
              action={
                !snapshot.projects.length && (
                  <Link href="/settings/projects" className="text-sm text-accent">
                    Add your first project
                  </Link>
                )
              }
            />
          )}
          {page.hasMore && (
            <Button variant="outline" size="sm" disabled={page.busy} onClick={page.more}>
              Load older runs
            </Button>
          )}
        </div>
        {chosen && (
          <RunListSelect
            picked={chosen}
            finished={finished}
            onPickAll={(ids) => setPicked(new Set(ids))}
            onDone={() => {
              setPicked(null);
              reload();
            }}
          />
        )}
      </section>
      {listOpen && <div className="runs-backdrop" onClick={() => setListOpen(false)} />}
      <RunListContext.Provider value={{ show: () => setListOpen(true), reload }}>
        <div className="runs-open">{children}</div>
      </RunListContext.Provider>
    </div>
  );
}
