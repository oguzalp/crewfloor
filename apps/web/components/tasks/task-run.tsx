'use client';
import Link from 'next/link';
import { label } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';

/** The task's newest run: who and how it stands, or that it waits for your answer. */
export function TaskRun({ taskId }: { taskId: string }) {
  const { snapshot } = useWorkspace();
  const run = snapshot.runs.find((r) => r.taskId === taskId);
  if (!run) return null;
  const agent = snapshot.agents.find((a) => a.id === run.agentId)?.name ?? run.provider;
  const asks = snapshot.approvals.some((a) => a.runId === run.id);
  return (
    <Link className="task-run" data-asks={asks || undefined} href={`/runs/${run.id}`}>
      {asks ? `${agent} needs your answer` : `${agent}: ${label(run.status)}`}
    </Link>
  );
}
