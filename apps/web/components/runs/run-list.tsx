'use client';
import Link from 'next/link';
import { quietFor } from '@crewfloor/shared';
import { useWorkspace } from '../shell/workspace';
import { ended, label, relative } from '../shell/lib/format';
import { findProject } from '../shell/lib/snapshot';
import { cn } from '../ui/utils';
import { isQuiet } from './quiet';
import { groupRuns } from './run-groups';

type Row = Record<string, any>;

/** Who ran it, its status when that says something, where and when. */
function RunLine({ run }: { run: Row }) {
  const { snapshot, selectedProject } = useWorkspace();
  const task = snapshot.tasks.find((t) => t.id === run.taskId);
  const agent = snapshot.agents.find((a) => a.id === run.agentId);
  const project = selectedProject ? null : findProject(snapshot, run.projectId)?.name;
  return (
    <span className="run-line">
      <span className="truncate">{task?.title ?? run.prompt.trim().split('\n')[0]}</span>
      <small>
        <span className={cn('run-line-status', run.status)}>{label(run.status)}</span>
        <span className="truncate">
          {[agent?.name ?? run.provider, project].filter(Boolean).join(' · ')}
        </span>
        <span className="nowrap ml-auto">{relative(run.updatedAt)}</span>
      </small>
      {isQuiet(run) && (
        <small className="run-quiet">No activity for {quietFor(run.quietSince)}</small>
      )}
    </span>
  );
}

/** The runs in groups by what they need; with `picked` each finished one has a checkbox (#223). */
export function RunList({
  runs,
  current,
  href,
  onOpen,
  picked,
  onPick,
}: {
  runs: Row[];
  current: string | null;
  href: (id: string) => string;
  onOpen: () => void;
  picked: Set<string> | null;
  onPick: (id: string) => void;
}) {
  return groupRuns(runs).map((group) => (
    <section key={group.name} aria-label={group.name}>
      <h3 className="run-group">{group.name}</h3>
      <ul>
        {group.runs.map((run) => (
          <li key={run.id}>
            {picked ? (
              <label className="run-row" data-disabled={!ended(run.status) || undefined}>
                <input
                  type="checkbox"
                  className="mt-1 size-3.5 shrink-0 accent-accent"
                  checked={picked.has(run.id)}
                  disabled={!ended(run.status)}
                  onChange={() => onPick(run.id)}
                />
                <RunLine run={run} />
              </label>
            ) : (
              <Link
                className="run-row"
                href={href(run.id)}
                aria-current={run.id === current ? 'page' : undefined}
                onClick={onOpen}
              >
                <RunLine run={run} />
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  ));
}
