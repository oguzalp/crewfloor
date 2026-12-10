'use client';
import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Bot, Play } from 'lucide-react';
import { Button } from '../ui/button';
import { cn } from '../ui/utils';
import { Empty, SearchBox, matching } from '../shell/common';
import { useWorkspace } from '../shell/workspace';
import { RunTable } from './run-table';
import { mergeRuns, useRunsPage } from './use-runs-page';
import { findProject } from '../shell/lib/snapshot';

type Row = Record<string, any>;

// Classic "Agent activity" (active), "Recent work" and "Managed runs" lists as one filtered list.
const filters: { name: string; match: (r: Row) => boolean }[] = [
  { name: 'All', match: () => true },
  { name: 'Running', match: (r) => ['running', 'dispatching'].includes(r.status) },
  { name: 'Awaiting approval', match: (r) => r.status === 'waiting_approval' },
  { name: 'Done', match: (r) => r.status === 'completed' },
  {
    name: 'Interrupted',
    match: (r) => ['interrupted', 'failed', 'cancelled'].includes(r.status),
  },
  // #286: archived runs are not in the snapshot; this filter loads them.
  { name: 'Archived', match: () => true },
];

export function RunsScreen({ children }: { children: ReactNode }) {
  const { snapshot, openLaunch, selectedProject, act, request, loading } = useWorkspace();
  const [filter, setFilter] = useState('All');
  const [query, setQuery] = useState('');
  const detailOpen = usePathname() !== '/runs';
  // Chat's Runs button opens this list filtered to one conversation.
  const conversation = useSearchParams().get('conversation');
  const match = filters.find((f) => f.name === filter)!.match;
  const showArchived = filter === 'Archived';
  // Server pages past the snapshot's newest 200, for this project / conversation / archive view.
  const page = useRunsPage({
    archived: showArchived,
    projectId: selectedProject,
    conversationId: conversation,
    // Archiving or restoring moves a run in or out of the snapshot; reload the archived view then.
    version: showArchived ? snapshot.runs.length : 0,
  });
  const archiveFinished = () => {
    if (confirm('Archive every finished run in this view? Usage and budgets keep counting them.'))
      void act(
        () =>
          request('/runs/archive-finished', selectedProject ? { projectId: selectedProject } : {}),
        (r: { archived: number }) => `Archived ${r.archived} runs`,
      );
  };
  const runs = matching(
    (showArchived ? (page.runs ?? []) : mergeRuns(snapshot.runs, page.runs)).filter(
      (r) =>
        (!selectedProject || r.projectId === selectedProject) &&
        (!conversation || r.conversationId === conversation) &&
        match(r),
    ),
    query,
  );
  const projectName = (id: string) => findProject(snapshot, id)?.name || 'Project';

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-medium">Runs</h1>
        <div className="flex items-center gap-2">
          <Button variant="outline" disabled={loading} onClick={archiveFinished}>
            Archive finished
          </Button>
          <Button onClick={() => openLaunch()}>
            <Play size={14} /> Launch agent
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Run filters">
        {filters.map((f) => (
          <button
            key={f.name}
            aria-pressed={filter === f.name}
            onClick={() => setFilter(f.name)}
            className={cn(
              'rounded-pill border border-line px-3 py-1 text-sm text-muted',
              filter === f.name && 'border-accent text-text',
            )}
          >
            {f.name}
          </button>
        ))}
        {conversation && (
          <Link href="/runs" className="text-sm text-accent">
            One conversation · Show all runs
          </Link>
        )}
      </div>
      <SearchBox
        value={query}
        onChange={setQuery}
        placeholder="Search runs, prompts, or providers…"
      />
      <div className={cn('grid gap-4', detailOpen && 'min-[1500px]:grid-cols-2')}>
        <section className="panel">
          {snapshot.runs.length || showArchived ? (
            <>
              <RunTable runs={runs} projectName={projectName} />
              {page.hasMore && (
                <div className="flex justify-center p-3">
                  <Button variant="outline" size="sm" disabled={page.busy} onClick={page.more}>
                    Load older runs
                  </Button>
                </div>
              )}
            </>
          ) : (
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
        </section>
        <section className="panel">{children}</section>
      </div>
    </div>
  );
}
