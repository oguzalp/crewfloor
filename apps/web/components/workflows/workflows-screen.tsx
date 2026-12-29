'use client';
import { useCallback, useEffect, useState } from 'react';
import { Plus, Workflow } from 'lucide-react';
import { Button } from '../ui/button';
import { Empty } from '../shell/common';
import { inProject } from '../shell/lib/project-scope';
import { useWorkspace } from '../shell/workspace';
import { WorkflowCard } from './workflow-card';
import { WorkflowEditor } from './workflow-editor';
import { needsYou, openState, type InstanceRow } from './instance-model';
import type { WorkflowRow } from './workflow-form';

type Row = Record<string, any>;

/** DESIGN "Workflows": a card per workflow and the editor drawer. */
export function WorkflowsScreen() {
  const { request, setError, snapshot, selectedProject } = useWorkspace();
  const [all, setWorkflows] = useState<WorkflowRow[] | null>(null);
  const [sources, setSources] = useState<Row[]>([]);
  // undefined: drawer closed; null: a new workflow.
  const [editing, setEditing] = useState<WorkflowRow | null | undefined>(undefined);
  // Per workflow, as its card loads them.
  const [open, setOpen] = useState<Record<string, InstanceRow[]>>({});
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
  const onOpen = useCallback(
    (id: string, instances: InstanceRow[]) => setOpen((rows) => ({ ...rows, [id]: instances })),
    [],
  );
  const workflows = all?.filter((w) => inProject(selectedProject, w.projectId)) ?? null;
  // #285: archived workflows are listed apart, behind a toggle.
  const archived = workflows?.filter((w) => w.archivedAt) ?? [];
  const shown = workflows?.filter((w) => !w.archivedAt || showArchived) ?? null;
  const states = (workflows ?? []).flatMap((w) =>
    (open[w.id] ?? []).map((i) => openState(i, snapshot)),
  );
  const asking = states.filter(needsYou).length;

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-medium">Workflows</h1>
          <p className="text-sm text-muted">
            {states.length
              ? `${states.length} ${states.length === 1 ? 'task' : 'tasks'} open${asking ? `, ${asking} ${asking === 1 ? 'needs' : 'need'} you` : ''}`
              : 'Steps a task goes through, each run by an agent or a role, with loops and approvals.'}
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
              onEdit={() => setEditing(w)}
              onChanged={load}
              onOpen={onOpen}
            />
          ))
        : shown &&
          !archived.length && (
            <section className="panel">
              <Empty
                icon={Workflow}
                title={all?.length ? 'No workflows in this project' : 'No workflows yet'}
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
