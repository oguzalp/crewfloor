'use client';
import { useCallback, useMemo, useState } from 'react';
import { useWorkspace } from '../shell/workspace';
import { findProject } from '../shell/lib/snapshot';
import { OPEN, type InstanceRow } from './instance-model';
import { liveBadges, stepSubtitle, targetText } from './step-summary';
import { WorkflowCanvas, type CanvasStep } from './workflow-canvas';
import { instancePath, routesOf, workflowEdges } from './workflow-edges';
import type { WorkflowRow } from './workflow-form';
import { StepDetails } from './workflow-node-details';

const NO_PATH = { nodes: new Set<string>(), edges: new Set<string>() };

/** #129: a workflow's steps and routes, with the path of the chosen instance. */
export function WorkflowDiagramView({
  workflow,
  instance,
  onEditStep,
}: {
  workflow: WorkflowRow;
  instance?: InstanceRow;
  onEditStep: (index: number) => void;
}) {
  const { snapshot } = useWorkspace();
  const [selected, setSelected] = useState<string | null>(null);
  const { steps } = workflow;
  const edges = useMemo(() => workflowEdges(steps), [steps]);
  const path = useMemo(
    () =>
      instance
        ? instancePath(steps, edges, instance.handoffs ?? [], instance.status === 'done')
        : NO_PATH,
    [instance, steps, edges],
  );
  const project = findProject(snapshot, workflow.projectId);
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
  const selectedIndex = steps.findIndex((s) => s.id === selected);
  return (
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
            onEdit={() => onEditStep(selectedIndex)}
          />
        )}
      </div>
      <details className="panel px-4 py-3 text-sm">
        <summary className="cursor-pointer text-muted">Steps as text</summary>
        <ol aria-label="Steps and routes" className="mt-2 flex list-decimal flex-col gap-1 pl-5">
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
  );
}
