'use client';
import Link from 'next/link';
import { Archive, ArchiveRestore, GitBranch, Play } from 'lucide-react';
import type { Runtime } from '@crewfloor/shared';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Avatar } from '../agents/org-chart';
import { useRuntimeLabel } from '../agents/editor-runtime';
import { departmentColor, usd } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import type { Conversation, Turn } from './chat-model';
import { findProject } from '../shell/lib/snapshot';

type Row = Record<string, any>;

/** Agent, title, where it works, run count and cost, and the thread's actions. */
export function ThreadHeader({
  conversation,
  turns,
  agent,
  onArchive,
}: {
  conversation: Conversation;
  turns: Turn[];
  agent: Row | undefined;
  onArchive: (archived: boolean) => void;
}) {
  const { snapshot } = useWorkspace();
  const runtimeLabel = useRuntimeLabel();
  const department = snapshot.departments.find((d) => d.id === agent?.departmentId);
  const project = findProject(snapshot, conversation.projectId);
  const runtime = agent?.runtime as Runtime | undefined;
  const worktree =
    runtime !== 'openrouter' && [...turns].reverse().find((t) => t.worktree)?.worktree;
  const cost = turns.reduce((sum, t) => sum + (t.costUsd ?? 0), 0);
  const archived = !!conversation.archivedAt;
  return (
    <header className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
      <Avatar name={agent?.name ?? '?'} color={departmentColor(department?.name ?? 'shared')} />
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-md font-medium">{conversation.title}</h2>
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <span>
            {agent?.name ?? 'Unknown agent'} · {agent?.role || 'No role'} ·{' '}
            {department?.name ?? 'No department'}
          </span>
          {agent && <Badge>{runtimeLabel(agent)}</Badge>}
          <span>{project?.name ?? 'Project'}</span>
          {worktree && (
            <span className="flex items-center gap-1 font-mono text-2xs">
              <GitBranch size={12} />
              {worktree.split('/').at(-1)}
            </span>
          )}
        </p>
      </div>
      <small className="font-mono text-xs text-faint">
        {turns.length} {turns.length === 1 ? 'run' : 'runs'} · {usd(cost)}
      </small>
      <Button asChild variant="outline" size="sm">
        <Link href={`/runs?conversation=${conversation.id}`}>
          <Play size={14} /> Runs
        </Link>
      </Button>
      <Button variant="ghost" size="sm" onClick={() => onArchive(!archived)}>
        {archived ? <ArchiveRestore size={14} /> : <Archive size={14} />}
        {archived ? 'Unarchive' : 'Archive'}
      </Button>
    </header>
  );
}
