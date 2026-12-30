'use client';
import { X } from 'lucide-react';
import type { WorkflowStep } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { useWorkspace } from '../shell/workspace';
import { rolePick } from './workflow-form';
import { StepEditor } from './workflow-step-editor';
import type { DraftStep } from './workflow-graph';

/**
 * #133: the list editor's step form, next to the canvas. A name change goes through `onRename`
 * so the routes that name the step follow; the order comes from the routes, so no move arrows.
 */
export function CanvasStepPanel(props: {
  step: DraftStep;
  index: number;
  steps: DraftStep[];
  /** The agents of the workflow's project. */
  agents: Record<string, any>[];
  error?: string;
  onChange: (patch: Partial<WorkflowStep>) => void;
  onRename: (name: string) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const { snapshot } = useWorkspace();
  const { step, agents } = props;
  const roles = [...new Set(agents.map((a) => a.role as string).filter(Boolean))];
  const labels = [...new Set(snapshot.tasks.flatMap((t) => t.labels ?? []))].sort();
  return (
    <aside aria-label={`Edit step ${step.name}`} className="panel flex flex-col gap-2 p-3 text-sm">
      <div className="flex items-center justify-between">
        <h2 className="text-md font-medium">Edit step</h2>
        <Button size="icon" variant="ghost" aria-label="Close step panel" onClick={props.onClose}>
          <X size={15} />
        </Button>
      </div>
      <StepEditor
        step={step}
        index={props.index}
        count={props.steps.length}
        names={props.steps.map((s) => s.name)}
        agents={agents}
        roles={roles}
        labels={labels}
        pick={
          step.targetKind === 'role'
            ? rolePick(step.target, agents, snapshot.runs, snapshot.settings.killSwitch)
            : null
        }
        error={props.error}
        onChange={({ name, ...patch }) => {
          if (name !== undefined && name !== step.name) props.onRename(name);
          if (Object.keys(patch).length) props.onChange(patch);
        }}
        onRemove={props.onRemove}
      />
    </aside>
  );
}
