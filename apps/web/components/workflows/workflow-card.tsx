'use client';
import { useCallback, useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Switch } from '../ui/switch';
import { useWorkspace } from '../shell/workspace';
import { cn } from '../ui/utils';
import { WorkflowActions } from './workflow-actions';
import { InstancesTable, OPEN, type InstanceRow } from './instances-table';
import { triggerSummary, type WorkflowRow } from './workflow-form';
import { findProject } from '../shell/lib/snapshot';

type Row = Record<string, any>;

/**
 * DESIGN "Workflows": name, trigger, enabled switch, the chain of steps with the current step of
 * open instances highlighted, settings, then the instances. `tick` changes on a workflow event.
 */
export function WorkflowCard(props: {
  workflow: WorkflowRow;
  sources: Row[];
  tick: string;
  onEdit: () => void;
  onChanged: () => Promise<void>;
}) {
  const { workflow: w } = props;
  const { act, request, loading, setError, snapshot } = useWorkspace();
  const [instances, setInstances] = useState<InstanceRow[]>([]);
  const load = useCallback(
    () =>
      request(`/workflows/${w.id}/instances`)
        .then(setInstances)
        .catch((e: Error) => setError(e.message)),
    [request, w.id, setError],
  );
  useEffect(() => {
    void load();
  }, [load, props.tick]);
  const current = new Set(
    instances.filter((i) => OPEN.includes(i.status)).map((i) => i.currentStepId),
  );
  const toggle = (enabled: boolean) =>
    void act(
      async () => {
        const result = await request(`/workflows/${w.id}/${enabled ? 'enable' : 'disable'}`, {});
        await props.onChanged();
        return result;
      },
      (r) =>
        enabled ? `${w.name} enabled; ${r.matching} task(s) match now` : `${w.name} disabled`,
    );

  return (
    <article aria-label={`Workflow ${w.name}`} className="panel">
      <div className="flex items-center gap-3 px-4 pt-3">
        <button className="text-md font-medium hover:underline" onClick={props.onEdit}>
          {w.name}
        </button>
        <span className="text-sm text-muted">{triggerSummary(w, props.sources)}</span>
        {/* One control for the state (#189): the switch, with its word next to it. */}
        <span className="ml-auto flex items-center gap-2 text-sm text-muted">
          <WorkflowActions workflow={w} ran={instances.length > 0} onChanged={props.onChanged} />
          {w.archivedAt ? (
            'Archived'
          ) : (
            <>
              <span>{w.enabled ? 'Active' : 'Off'}</span>
              <Switch
                aria-label={`Enable ${w.name}`}
                checked={w.enabled}
                disabled={loading}
                onChange={toggle}
              />
            </>
          )}
        </span>
      </div>
      {/* Step nodes joined by connectors (#189); the current step of an open instance is filled. */}
      <ol aria-label="Steps" className="flex flex-wrap items-stretch gap-y-2 px-4 py-3">
        {w.steps.map((s, i) => (
          <li
            key={s.id}
            aria-current={current.has(s.id) ? 'step' : undefined}
            className="flex items-center"
          >
            {i > 0 && (
              <span aria-hidden className="flex items-center text-faint">
                <span className="h-px w-4 bg-line-2" />
                <ChevronRight size={14} className="-ml-1" />
              </span>
            )}
            <span
              className={cn(
                'flex min-w-28 flex-col rounded-card border border-line bg-panel-2 px-3 py-2 text-sm font-medium',
                current.has(s.id) && 'border-accent bg-accent text-accent-ink',
              )}
            >
              {s.name}
              <span className="text-xs font-normal opacity-70">
                {s.targetKind === 'merge_gate'
                  ? mergeSummary(findProject(snapshot, w.projectId))
                  : s.targetKind === 'branch'
                    ? `Label: ${s.transition.on_label?.label ?? ''}`
                    : s.targetKind === 'role'
                      ? s.target
                      : (snapshot.agents.find((a) => a.id === s.target)?.name ?? 'agent')}
              </span>
            </span>
          </li>
        ))}
      </ol>
      <p className="px-4 pb-3 text-xs text-muted">
        Loop limit {w.loopLimit} · Hand-off limit {w.maxDepth} ·{' '}
        {w.unattended ? 'Unattended · ' : ''}Isolation: one worktree per task
      </p>
      <InstancesTable
        workflowId={w.id}
        instances={instances}
        steps={w.steps}
        onChanged={() => void load()}
      />
    </article>
  );
}

const mergeSummary = (project?: Record<string, any>) =>
  project
    ? `${project.mergePolicy === 'human' ? 'asks first' : 'auto after review'} · ${project.mergeMethod}`
    : 'merge';
