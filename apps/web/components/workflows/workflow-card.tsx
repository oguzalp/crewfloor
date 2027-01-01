'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, ChevronRight, Network } from 'lucide-react';
import { Button } from '../ui/button';
import { Switch } from '../ui/switch';
import { cn } from '../ui/utils';
import { useWorkspace } from '../shell/workspace';
import { findProject } from '../shell/lib/snapshot';
import { relative } from '../shell/lib/format';
import { taskCode } from '../tasks/task-key';
import { workflowHref, type InstanceRow } from './instance-model';
import { MergeProblem } from './merge-problem';
import { OpenTasks } from './open-tasks';
import { StepStrip } from './step-strip';
import { stepSubtitle } from './step-summary';
import { useOpenInstances } from './use-open-instances';
import { WorkflowActions } from './workflow-actions';
import { triggerSummary, type WorkflowRow } from './workflow-form';

type Row = Record<string, any>;
const SHOWN = 5;

/**
 * DESIGN "Workflows": one line, and while a task is open its steps and open tasks below. Finished
 * tasks are one line too (#239); their list is the workflow's own page.
 */
export function WorkflowCard(props: {
  workflow: WorkflowRow;
  sources: Row[];
  onEdit: () => void;
  onChanged: () => Promise<void>;
  /** The open tasks after each load, for the page's summary. */
  onOpen: (workflowId: string, instances: InstanceRow[]) => void;
}) {
  const { workflow: w, onChanged, onOpen } = props;
  const { act, request, loading, snapshot } = useWorkspace();
  const { instances, reload, key } = useOpenInstances(w.id);
  // Undefined: open while a task is.
  const [toggled, setToggled] = useState<boolean | undefined>(undefined);
  const [step, setStep] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    if (instances) onOpen(w.id, instances);
  }, [instances, onOpen, w.id]);
  // A task started or finished: the finished line comes with the workflows.
  const known = useRef<string | null>(null);
  useEffect(() => {
    if (known.current !== null && known.current !== key) void onChanged();
    known.current = key;
  }, [key, onChanged]);

  const open = instances ?? [];
  const expanded = toggled ?? open.length > 0;
  // A step that was edited away filters nothing.
  const picked = w.steps.find((s) => s.id === step) ?? null;
  const shown = picked ? open.filter((i) => i.currentStepId === picked.id) : open;
  const finished = w.finished ?? { count: 0, last: null };
  const finishedText = `${finished.count} finished`;
  const toggle = (enabled: boolean) =>
    void act(
      async () => {
        const result = await request(`/workflows/${w.id}/${enabled ? 'enable' : 'disable'}`, {});
        await onChanged();
        return result;
      },
      (r) =>
        enabled ? `${w.name} enabled; ${r.matching} task(s) match now` : `${w.name} disabled`,
    );

  return (
    <article aria-label={`Workflow ${w.name}`} className="panel @container">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 pr-4 pl-2">
        <span className="flex max-w-full min-w-0 items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            aria-expanded={expanded}
            aria-label={`Details of ${w.name}`}
            onClick={() => setToggled(!expanded)}
          >
            <ChevronRight size={14} className={cn(expanded && 'rotate-90')} />
          </Button>
          <button className="text-left text-md font-medium hover:underline" onClick={props.onEdit}>
            {w.name}
          </button>
        </span>
        <span className="text-sm text-muted">{triggerSummary(w, props.sources)}</span>
        <span className="ml-auto flex flex-wrap items-center gap-3 text-sm text-muted">
          {!expanded && instances && (
            <>
              <span>{open.length ? `${open.length} open` : 'Nothing open'}</span>
              {finished.count > 0 && (
                <Link className="text-link" href={workflowHref(w.id, 'finished')}>
                  {finishedText}
                </Link>
              )}
            </>
          )}
          <Link
            href={workflowHref(w.id)}
            className="flex items-center gap-1 text-accent hover:underline"
          >
            <Network size={14} aria-hidden /> Diagram
          </Link>
          {(expanded || w.archivedAt) && instances && (
            <WorkflowActions
              workflow={w}
              ran={open.length + finished.count > 0}
              onChanged={onChanged}
            />
          )}
          {w.archivedAt ? (
            'Archived'
          ) : (
            // One control for the state (#189): the switch, with its word next to it.
            <span className="flex items-center gap-2">
              <span>{w.enabled ? 'Active' : 'Off'}</span>
              <Switch
                aria-label={`Enable ${w.name}`}
                checked={w.enabled}
                disabled={loading}
                onChange={toggle}
              />
            </span>
          )}
        </span>
      </div>
      {w.mergeProblem && !w.archivedAt && (
        <div className="px-4 pb-3 @2xl:pl-12">
          <MergeProblem text={w.mergeProblem} />
        </div>
      )}
      {expanded && (
        <>
          <div className="px-4 pb-3 @2xl:pl-12">
            <StepStrip
              steps={w.steps}
              subtitle={(s) => stepSubtitle(s, snapshot.agents, findProject(snapshot, w.projectId))}
              instances={open}
              picked={picked?.id ?? null}
              onPick={setStep}
            />
          </div>
          {shown.length > 0 ? (
            <OpenTasks
              workflowId={w.id}
              instances={shown}
              steps={w.steps}
              limit={all ? undefined : SHOWN}
              onChanged={() => void reload()}
            />
          ) : (
            <p className="border-t border-line px-4 py-3 text-sm text-muted">
              {picked ? `No task is at ${picked.name} now.` : 'Nothing open.'}
            </p>
          )}
          {shown.length > SHOWN && (
            <div className="border-t border-line px-2 py-1">
              <Button variant="ghost" size="sm" onClick={() => setAll(!all)}>
                {all ? 'Show fewer' : `Show ${shown.length - SHOWN} more open`}
              </Button>
            </div>
          )}
          {finished.count > 0 && (
            <div className="finished-line">
              <Check size={16} aria-hidden className="text-[var(--status-done-text)]" />
              <span className="whitespace-nowrap">{finishedText}</span>
              {finished.last && (
                <span className="min-w-0 flex-1 truncate text-muted">
                  Last: {taskCode({ ...finished.last, id: finished.last.taskId })}{' '}
                  {finished.last.title}, {relative(finished.last.finishedAt).toLowerCase()}
                </span>
              )}
              <Link className="text-link ml-auto" href={workflowHref(w.id, 'finished')}>
                Show finished
              </Link>
            </div>
          )}
        </>
      )}
    </article>
  );
}
