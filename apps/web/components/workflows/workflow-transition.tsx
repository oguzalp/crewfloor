'use client';
import type { Target, Transition, WorkflowStep } from '@crewfloor/shared';
import { EditorField } from '../agents/editor-field';
import { decodeTarget, encodeTarget } from './workflow-form';
import { SelectField } from '../ui/select-field';

function TargetSelect(props: {
  label: string;
  names: string[];
  value: Target | undefined;
  onChange: (t: Target | undefined) => void;
}) {
  return (
    <EditorField label={props.label}>
      <SelectField
        value={encodeTarget(props.value)}
        onChange={(e) => props.onChange(decodeTarget(e.target.value))}
      >
        <option value="">Choose…</option>
        <option value="end">End the workflow</option>
        <option value="escalate">Escalate to me</option>
        {props.names.map((n) => (
          <option key={`step:${n}`} value={`step:${n}`}>
            Next: {n}
          </option>
        ))}
        {props.names.map((n) => (
          <option key={`back:${n}`} value={`back:${n}`}>
            Back to: {n}
          </option>
        ))}
      </SelectField>
    </EditorField>
  );
}

export function TransitionFields({
  step,
  names,
  labels,
  onChange,
}: {
  step: WorkflowStep;
  names: string[];
  labels: string[];
  onChange: (patch: Partial<WorkflowStep>) => void;
}) {
  const t = step.transition;
  if (step.targetKind === 'branch') {
    const rule = t.on_label ?? { label: '', yes: { end: true }, no: { end: true } };
    const setRule = (patch: Partial<typeof rule>) =>
      onChange({ transition: { on_label: { ...rule, ...patch } } });
    return (
      <div className="grid grid-cols-3 gap-3">
        <EditorField label="Task has the label">
          <input
            list="workflow-labels"
            value={rule.label}
            placeholder="needs-scoping"
            onChange={(e) => setRule({ label: e.target.value })}
          />
          <datalist id="workflow-labels">
            {labels.map((l) => (
              <option key={l} value={l} />
            ))}
          </datalist>
        </EditorField>
        <TargetSelect
          label="If it has it"
          names={names}
          value={rule.yes}
          onChange={(yes) => setRule({ yes: yes! })}
        />
        <TargetSelect
          label="If not"
          names={names}
          value={rule.no}
          onChange={(no) => setRule({ no: no! })}
        />
      </div>
    );
  }
  const verdict = !!t.on_verdict;
  // `on_handoff` has no editor yet; it is kept as saved. "Choose…" leaves a target undefined on
  // purpose so the shared contract refuses it inline.
  const set = (patch: Partial<Transition>) => onChange({ transition: { ...t, ...patch } });
  return (
    <div className="grid grid-cols-3 gap-3">
      <EditorField label="When the step ends">
        <SelectField
          value={verdict ? 'verdict' : 'complete'}
          onChange={(e) =>
            set(
              e.target.value === 'verdict'
                ? {
                    on_complete: undefined,
                    on_verdict: { pass: { end: true }, fail: { end: true } },
                  }
                : { on_verdict: undefined, on_complete: { end: true } },
            )
          }
        >
          <option value="complete">It completes</option>
          {step.targetKind !== 'merge_gate' && <option value="verdict">It gives a verdict</option>}
        </SelectField>
      </EditorField>
      {verdict ? (
        <>
          <TargetSelect
            label="On pass"
            names={names}
            value={t.on_verdict?.pass}
            onChange={(pass) => set({ on_verdict: { ...t.on_verdict!, pass: pass! } })}
          />
          <TargetSelect
            label="On fail"
            names={names}
            value={t.on_verdict?.fail}
            onChange={(fail) => set({ on_verdict: { ...t.on_verdict!, fail: fail! } })}
          />
        </>
      ) : (
        <TargetSelect
          label="Then"
          names={names}
          value={t.on_complete}
          onChange={(on_complete) => set({ on_complete })}
        />
      )}
    </div>
  );
}
