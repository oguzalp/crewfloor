'use client';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import type { WorkflowStep } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { EditorField } from '../agents/editor-field';
import { TransitionFields } from './workflow-transition';
import { MarkdownEditor } from '../ui/markdown-editor';
import { SelectField } from '../ui/select-field';
import { BranchesEditor } from './workflow-branches';
import { parallelDefaults } from './workflow-draft';

type Row = Record<string, any>;
type StepProps = {
  step: WorkflowStep;
  index: number;
  count: number;
  names: string[];
  agents: Row[];
  roles: string[];
  /** #27: labels on the project's tasks, suggested for a branch step. */
  labels: string[];
  pick: string | null;
  error?: string;
  onChange: (patch: Partial<WorkflowStep>) => void;
  /** Absent on the canvas (#133), where the order follows the routes. */
  onMove?: (delta: -1 | 1) => void;
  onRemove: () => void;
};

/** One step: who runs it, the prompt, where it goes next and whether it asks first. */
export function StepEditor(props: StepProps) {
  const { step, index, count, agents, roles, pick, error, onChange } = props;
  const label = `Step ${index + 1}`;
  const merge = step.targetKind === 'merge_gate';
  const branch = step.targetKind === 'branch';
  const parallel = step.targetKind === 'parallel';
  const noAgent = merge || branch || parallel;
  return (
    <fieldset
      aria-label={label}
      className="flex flex-col gap-2 rounded-md border border-line p-3"
      data-testid="workflow-step"
    >
      <div className="flex items-end gap-2">
        <EditorField label={`${label} name`}>
          <input value={step.name} onChange={(e) => onChange({ name: e.target.value })} />
        </EditorField>
        <span className="ml-auto flex gap-1">
          {props.onMove && (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Move ${label} up`}
                disabled={index === 0}
                onClick={() => props.onMove?.(-1)}
              >
                <ArrowUp size={14} />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Move ${label} down`}
                disabled={index === count - 1}
                onClick={() => props.onMove?.(1)}
              >
                <ArrowDown size={14} />
              </Button>
            </>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Remove ${label}`}
            disabled={count === 1}
            onClick={props.onRemove}
          >
            <Trash2 size={14} />
          </Button>
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <EditorField label="Runs on">
          <SelectField
            value={step.targetKind}
            onChange={(e) => {
              const kind = e.target.value as WorkflowStep['targetKind'];
              // #139: a parallel step brings its branches; leaving it drops them.
              if (kind === 'parallel') return onChange({ targetKind: kind, ...parallelDefaults() });
              onChange({
                branches: undefined,
                targetKind: kind,
                target: kind === 'merge_gate' ? 'merge' : kind === 'branch' ? 'branch' : '',
                ...(kind === 'merge_gate'
                  ? { approvalBefore: false, transition: { on_complete: { end: true } } }
                  : kind === 'branch'
                    ? {
                        approvalBefore: false,
                        promptTemplate: '',
                        transition: {
                          on_label: { label: '', yes: { end: true }, no: { end: true } },
                        },
                      }
                    : step.targetKind === 'branch' || step.targetKind === 'parallel'
                      ? { promptTemplate: '', transition: { on_complete: { end: true } } }
                      : {}),
              });
            }}
          >
            <option value="role">Any agent with a role</option>
            <option value="agent">A fixed agent</option>
            <option value="merge_gate">Merge the pull request (no agent)</option>
            <option value="branch">Branch on a label (no agent)</option>
            <option value="parallel">Run branches in parallel</option>
          </SelectField>
        </EditorField>
        {parallel ? (
          <p className="self-end pb-2 text-sm text-muted">
            Starts every branch at once and joins their reports before the next step.
          </p>
        ) : branch ? (
          <p className="self-end pb-2 text-sm text-muted">
            Goes to the next step by whether the task has a label, without starting a run.
          </p>
        ) : merge ? (
          <p className="self-end pb-2 text-sm text-muted">
            Merges the previous step&apos;s pull request under the project&apos;s merge policy.
          </p>
        ) : step.targetKind === 'agent' ? (
          <EditorField label="Agent">
            <SelectField value={step.target} onChange={(e) => onChange({ target: e.target.value })}>
              <option value="">Choose…</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </SelectField>
          </EditorField>
        ) : (
          <EditorField
            label="Role"
            hint={step.target ? `Picks now: ${pick ?? 'nobody free'}` : undefined}
          >
            <input
              list="workflow-roles"
              value={step.target}
              onChange={(e) => onChange({ target: e.target.value })}
            />
            <datalist id="workflow-roles">
              {roles.map((r) => (
                <option key={r} value={r} />
              ))}
            </datalist>
          </EditorField>
        )}
      </div>
      {!noAgent && (
        <EditorField
          label="Prompt template"
          hint="Placeholders: {{task.title}}, {{task.description}}, {{task.url}}, {{handoff}} (the previous step's summary)"
        >
          <MarkdownEditor
            rows={8}
            value={step.promptTemplate}
            onChange={(e) => onChange({ promptTemplate: e.target.value })}
          />
        </EditorField>
      )}
      {parallel && (
        <BranchesEditor
          branches={step.branches ?? []}
          agents={agents}
          roles={roles}
          onChange={(branches) => onChange({ branches })}
        />
      )}
      <TransitionFields step={step} names={props.names} labels={props.labels} onChange={onChange} />
      {(!noAgent || parallel) && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-3.5 accent-accent"
            checked={step.approvalBefore}
            onChange={(e) => onChange({ approvalBefore: e.target.checked })}
          />
          Ask for approval before this step
        </label>
      )}
      {error && (
        <small role="alert" className="error-text">
          {error}
        </small>
      )}
    </fieldset>
  );
}
