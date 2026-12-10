'use client';
import { useCallback, useEffect, useState } from 'react';
import { Plus, Workflow } from 'lucide-react';
import { Button } from '../ui/button';
import { Empty } from '../shell/common';
import { useWorkspace } from '../shell/workspace';
import { WorkflowCard } from './workflow-card';
import { WorkflowEditor } from './workflow-editor';
import type { WorkflowRow } from './workflow-form';

type Row = Record<string, any>;
// Events that move an instance: a step hand-off, a step run's status, an inbox answer.
const MOVES = ['handoff', 'status', 'approval_resolved'];

/** DESIGN "Workflows": a card per workflow and the editor drawer. */
export function WorkflowsScreen() {
  const { request, activity, now, setError, snapshot } = useWorkspace();
  const [workflows, setWorkflows] = useState<WorkflowRow[] | null>(null);
  const [sources, setSources] = useState<Row[]>([]);
  // undefined: drawer closed; null: a new workflow.
  const [editing, setEditing] = useState<WorkflowRow | null | undefined>(undefined);
  const [showArchived, setShowArchived] = useState(false);
  const load = useCallback(
    () =>
      Promise.all([request('/workflows'), request('/task-sources')])
        .then(([w, s]) => {
          setWorkflows(w);
          setSources(s);
        })
        .catch((e: Error) => setError(e.message)),
    [request, setError],
  );
  useEffect(() => {
    void load();
  }, [load]);
  // The live event reloads instances at once; the 5 s workspace tick catches anything else.
  const tick = `${activity.find((e) => MOVES.includes(e.type))?.id ?? ''}:${now}`;
  // #285: archived workflows are listed apart, behind a toggle.
  const archived = workflows?.filter((w) => w.archivedAt) ?? [];
  const shown = workflows?.filter((w) => !w.archivedAt || showArchived) ?? null;

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-medium">Workflows</h1>
          <p className="text-sm text-muted">
            Steps a task goes through, each run by an agent or a role, with loops and approvals.
          </p>
        </div>
        <Button onClick={() => setEditing(null)} disabled={!snapshot.projects.length}>
          <Plus size={15} /> New workflow
        </Button>
      </div>
      {archived.length > 0 && (
        <label className="flex items-center gap-2 self-start text-sm text-muted">
          <input
            type="checkbox"
            className="size-3.5 accent-accent"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
          />
          Show archived ({archived.length})
        </label>
      )}
      {shown?.length
        ? shown.map((w) => (
            <WorkflowCard
              key={w.id}
              workflow={w}
              sources={sources}
              tick={tick}
              onEdit={() => setEditing(w)}
              onChanged={load}
            />
          ))
        : shown &&
          !archived.length && (
            <section className="panel">
              <Empty
                icon={Workflow}
                title="No workflows yet"
                description={
                  snapshot.projects.length
                    ? 'Create one: for example Develop, then QA that sends failures back.'
                    : 'Add a project first; a workflow runs its steps in a project.'
                }
              />
            </section>
          )}
      {editing !== undefined && (
        <WorkflowEditor
          key={editing?.id ?? 'new'}
          workflow={editing}
          sources={sources}
          onClose={() => setEditing(undefined)}
          onSaved={load}
        />
      )}
    </div>
  );
}
