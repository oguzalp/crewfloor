'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft, Pencil, Workflow } from 'lucide-react';
import { handoffsNeeded } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Segmented } from '../ui/segmented';
import { useWorkspace } from '../shell/workspace';
import { FinishedTasks } from './finished-tasks';
import type { WorkflowView } from './instance-model';
import { InstancePicker } from './instance-picker';
import { MergeProblem } from './merge-problem';
import { OpenTasks } from './open-tasks';
import { useChosenInstance } from './use-chosen-instance';
import { useOpenInstances } from './use-open-instances';
import { WorkflowCanvasEditor } from './workflow-canvas-editor';
import { WorkflowDiagramView } from './workflow-diagram-view';
import { WorkflowEditor } from './workflow-editor';
import { triggerSummary, type WorkflowRow } from './workflow-form';

type Row = Record<string, any>;
// `?path=`: the instance whose path the diagram shows; this word when none was chosen on purpose.
const NONE = 'none';

/** The view and the chosen path are part of the address, so Back and a shared link keep them. */
function useWorkflowAddress() {
  const params = useSearchParams();
  const view = params.get('view');
  const show = (next: WorkflowView, path?: string) => {
    const url = new URL(window.location.href);
    if (next === 'diagram') url.searchParams.delete('view');
    else url.searchParams.set('view', next);
    if (path) url.searchParams.set('path', path);
    window.history.pushState(null, '', url.pathname + url.search);
  };
  return {
    view: (view === 'open' || view === 'finished' ? view : 'diagram') as WorkflowView,
    path: params.get('path'),
    show,
  };
}

const settingsLine = (w: WorkflowRow) =>
  [
    w.archivedAt ? 'Archived' : w.enabled ? 'Active' : 'Off',
    `Loop limit ${w.loopLimit}`,
    `Hand-off limit ${w.maxDepth ?? `${handoffsNeeded(w.steps, w.loopLimit)} (automatic)`}`,
    ...(w.unattended ? ['Unattended'] : []),
  ].join(' · ');

/** One workflow: its diagram (#129), its open tasks and the finished ones (#239). */
export function WorkflowScreen({ id }: { id: string }) {
  const { request, setError } = useWorkspace();
  const { view, path, show } = useWorkflowAddress();
  const [workflow, setWorkflow] = useState<WorkflowRow | null>(null);
  const [sources, setSources] = useState<Row[]>([]);
  const [finishedCount, setFinishedCount] = useState<number | null>(null);
  const [editing, setEditing] = useState<{ step?: number } | null>(null);
  const [onCanvas, setOnCanvas] = useState(false);
  const { instances, reload, key } = useOpenInstances(id);
  const load = useCallback(
    () =>
      Promise.all([request(`/workflows/${id}`), request('/task-sources')])
        .then(([w, s]) => {
          setWorkflow(w);
          setSources(s);
        })
        .catch((e: Error) => setError(e.message)),
    [request, id, setError],
  );
  useEffect(() => {
    void load();
  }, [load]);
  // Apart from `workflow`, which stays the same object while its editor is open.
  useEffect(() => {
    if (key === null) return;
    request(`/workflows/${id}`)
      .then((w: WorkflowRow) => setFinishedCount(w.finished?.count ?? 0))
      .catch((e: Error) => setError(e.message));
  }, [key, request, id, setError]);

  // The newest open instance unless one was chosen.
  const chosenId = path === NONE ? undefined : (path ?? instances?.at(-1)?.id);
  const { instance, recent } = useChosenInstance(id, chosenId, instances, key);
  if (!workflow) return <p className="p-6 text-sm text-muted">Loading workflow…</p>;
  // The API refuses a save while a task runs the workflow, so the canvas does not offer one.
  const running = !!instances?.length;
  const count = (n: number | null | undefined) => (n == null ? '' : ` (${n})`);
  const views: { value: WorkflowView; label: string }[] = [
    { value: 'diagram', label: 'Diagram' },
    { value: 'open', label: `Open${count(instances?.length)}` },
    { value: 'finished', label: `Finished${count(finishedCount)}` },
  ];

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center gap-3">
        {!onCanvas && (
          <Link href="/workflows" className="text-muted hover:text-text" aria-label="All workflows">
            <ArrowLeft size={16} />
          </Link>
        )}
        <div>
          <h1 className="text-xl font-medium">{workflow.name}</h1>
          <p className="text-sm text-muted">
            {triggerSummary(workflow, sources)} · {settingsLine(workflow)}
          </p>
        </div>
        {!onCanvas && (
          <span className="ml-auto flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              disabled={running || !!workflow.archivedAt}
              title={
                running
                  ? 'A task is running this workflow; wait for it or stop it first'
                  : undefined
              }
              onClick={() => setOnCanvas(true)}
            >
              <Workflow size={14} /> Edit on canvas
            </Button>
            <Button variant="outline" onClick={() => setEditing({})}>
              <Pencil size={14} /> Edit
            </Button>
          </span>
        )}
      </div>
      {onCanvas ? (
        <WorkflowCanvasEditor
          workflow={workflow}
          onSaved={(w) => {
            setWorkflow(w);
            setOnCanvas(false);
          }}
          onExit={() => setOnCanvas(false)}
        />
      ) : (
        <>
          {!workflow.archivedAt && <MergeProblem text={workflow.mergeProblem} />}
          <div className="flex flex-wrap items-center gap-3">
            <Segmented label="View" options={views} value={view} onChange={(v) => show(v)} />
            {view === 'diagram' && (
              <InstancePicker
                open={instances ?? []}
                recent={recent}
                chosen={instance}
                onChange={(next) => show('diagram', next || NONE)}
              />
            )}
          </div>
          {view === 'diagram' && (
            <WorkflowDiagramView
              workflow={workflow}
              instance={instance}
              onEditStep={(step) => setEditing({ step })}
            />
          )}
          {view === 'open' &&
            instances &&
            (instances.length ? (
              <section className="panel @container open-tasks-panel">
                <OpenTasks
                  workflowId={id}
                  instances={instances}
                  steps={workflow.steps}
                  onChanged={() => void reload()}
                />
              </section>
            ) : (
              <p className="py-8 text-center text-sm text-muted">
                No task is in this workflow right now.
              </p>
            ))}
          {view === 'finished' && (
            <FinishedTasks
              workflowId={id}
              version={key}
              onPath={(instanceId) => show('diagram', instanceId)}
              onChanged={() => void reload()}
            />
          )}
        </>
      )}
      {editing && (
        <WorkflowEditor
          workflow={workflow}
          sources={sources}
          focusStep={editing.step}
          onClose={() => setEditing(null)}
          onSaved={load}
        />
      )}
    </div>
  );
}
