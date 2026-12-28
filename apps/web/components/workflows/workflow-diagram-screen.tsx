'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Pencil, Workflow } from 'lucide-react';
import { Button } from '../ui/button';
import { useWorkspace } from '../shell/workspace';
import { findProject } from '../shell/lib/snapshot';
import { WorkflowCanvas, type CanvasStep } from './workflow-canvas';
import { instancePath, routesOf, workflowEdges } from './workflow-edges';
import { WorkflowEditor } from './workflow-editor';
import { WorkflowCanvasEditor } from './workflow-canvas-editor';
import { triggerSummary, type WorkflowRow } from './workflow-form';
import { OPEN, type InstanceRow } from './instances-table';
import { InstancePicker } from './instance-picker';
import { StepDetails } from './workflow-node-details';
import { liveBadges, stepSubtitle, targetText } from './step-summary';

type Row = Record<string, any>;
const MOVES = ['handoff', 'status', 'approval_resolved'];
const NO_PATH = { nodes: new Set<string>(), edges: new Set<string>() };

/** #129: one workflow as a diagram, with the path of a chosen instance. */
export function WorkflowDiagramScreen({ id }: { id: string }) {
  const { request, activity, now, setError, snapshot } = useWorkspace();
  const [workflow, setWorkflow] = useState<WorkflowRow | null>(null);
  const [sources, setSources] = useState<Row[]>([]);
  const [instances, setInstances] = useState<InstanceRow[]>([]);
  // undefined: follow the newest open instance; '': none chosen.
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ step?: number } | null>(null);
  const [onCanvas, setOnCanvas] = useState(false);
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
  const tick = `${activity.find((e) => MOVES.includes(e.type))?.id ?? ''}:${now}`;
  useEffect(() => {
    request(`/workflows/${id}/instances`)
      .then(setInstances)
      .catch((e: Error) => setError(e.message));
  }, [request, id, setError, tick]);

  const steps = useMemo(() => workflow?.steps ?? [], [workflow]);
  const edges = useMemo(() => workflowEdges(steps), [steps]);
  const newestOpen = [...instances].reverse().find((i) => OPEN.includes(i.status));
  const instance = instances.find((i) => i.id === (picked ?? newestOpen?.id));
  const path = useMemo(
    () =>
      instance
        ? instancePath(steps, edges, instance.handoffs ?? [], instance.status === 'done')
        : NO_PATH,
    [instance, steps, edges],
  );
  const project = workflow ? findProject(snapshot, workflow.projectId) : undefined;
  const canvasSteps: CanvasStep[] = useMemo(
    () =>
      steps.map((s) => ({
        id: s.id,
        name: s.name,
        kind: s.targetKind,
        subtitle: stepSubtitle(s, snapshot.agents, project),
        badges: liveBadges(s, instance),
        current: !!instance && OPEN.includes(instance.status) && instance.currentStepId === s.id,
        visited: path.nodes.has(s.id),
        loops: instance?.loops[s.name] ?? 0,
        canvas: s.canvas,
      })),
    [steps, snapshot.agents, project, instance, path],
  );
  const open = useCallback(
    (stepId: string) => setSelected((s) => (s === stepId ? null : stepId)),
    [],
  );
  if (!workflow) return <p className="p-6 text-sm text-muted">Loading workflow…</p>;
  const selectedIndex = steps.findIndex((s) => s.id === selected);
  // The API refuses a save while a task runs the workflow, so the canvas does not offer one.
  const running = !!newestOpen;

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
            {triggerSummary(workflow, sources)} ·{' '}
            {workflow.archivedAt ? 'Archived' : workflow.enabled ? 'Active' : 'Off'} · Loop limit{' '}
            {workflow.loopLimit}
          </p>
        </div>
        {!onCanvas && (
          <span className="ml-auto flex flex-wrap items-center gap-2">
            <InstancePicker
              instances={instances}
              tasks={snapshot.tasks}
              value={instance?.id ?? ''}
              onChange={setPicked}
            />
            <Button
              variant="outline"
              disabled={running || !!workflow.archivedAt}
              title={
                running
                  ? 'A task is running this workflow; wait for it or stop it first'
                  : undefined
              }
              onClick={() => {
                setSelected(null);
                setOnCanvas(true);
              }}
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
          <div className="flow-layout">
            <section className="panel overflow-hidden">
              <WorkflowCanvas
                steps={canvasSteps}
                edges={edges}
                path={path}
                loopLimit={workflow.loopLimit}
                selected={selected}
                onOpen={open}
              />
            </section>
            {selectedIndex >= 0 && (
              <StepDetails
                step={steps[selectedIndex]!}
                subtitle={canvasSteps[selectedIndex]!.subtitle}
                onClose={() => setSelected(null)}
                onEdit={() => setEditing({ step: selectedIndex })}
              />
            )}
          </div>
          <details className="panel px-4 py-3 text-sm">
            <summary className="cursor-pointer text-muted">Steps as text</summary>
            <ol
              aria-label="Steps and routes"
              className="mt-2 flex list-decimal flex-col gap-1 pl-5"
            >
              {steps.map((s, i) => (
                <li key={s.id}>
                  <strong>{s.name}</strong> ({canvasSteps[i]!.subtitle})
                  {routesOf(s.transition).map((r, j) => (
                    <span key={j}>
                      {j === 0 ? ': ' : '; '}
                      {r.label ? `${r.label} → ` : '→ '}
                      {targetText(r.to)}
                    </span>
                  ))}
                </li>
              ))}
            </ol>
          </details>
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
