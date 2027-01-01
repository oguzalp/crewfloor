'use client';
import type { Target, Transition, WorkflowStep } from '@crewfloor/shared';
import { EditorField } from '../agents/editor-field';
import { decodeTarget, encodeTarget } from './workflow-form';
import { SelectField } from '../ui/select-field';
import { ReportFields, ReviewFields } from './workflow-report-fields';
import { TestsGateFields } from './workflow-tests-gate';

function TargetSelect(props: {
  label: string;
  names: string[];
  value: Target | undefined;
  onChange: (t: Target | undefined) => void;
  /** #178: the text of the empty choice; the route is then optional and goes to a step only. */
  none?: string;
}) {
  return (
    <EditorField label={props.label}>
      <SelectField
        value={encodeTarget(props.value)}
        onChange={(e) => props.onChange(decodeTarget(e.target.value))}
      >
        <option value="">{props.none ?? 'Choose…'}</option>
        {!props.none && (
          <>
            <option value="end">End the workflow</option>
            <option value="escalate">Escalate to me</option>
          </>
        )}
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
            placeholder="e.g. needs-design"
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
  const mode = t.on_outcome ? 'status' : t.on_verdict ? 'verdict' : 'complete';
  // `on_handoff` has no editor yet; it is kept as saved. "Choose…" leaves a target undefined on
  // purpose so the shared contract refuses it inline.
  const set = (patch: Partial<Transition>) => onChange({ transition: { ...t, ...patch } });
  const choose = (value: string) => {
    if (value === 'complete')
      return set({
        on_verdict: undefined,
        on_outcome: undefined,
        // Only a report has the other lists; the files a step adds do not need one (#159).
        review_if: t.review_if?.includes('deliverables') ? ['deliverables'] : undefined,
        on_complete: { end: true },
      });
    // #106: a verdict step becomes a status step with the same targets.
    return set({
      on_complete: undefined,
      on_verdict: undefined,
      on_outcome: {
        success: t.on_verdict?.pass ?? { end: true },
        failed: t.on_verdict?.fail ?? { end: true },
      },
    });
  };
  // Crewfloor's own steps report nothing: they complete or stop.
  const opensOrMerges = step.targetKind === 'merge_gate' || step.targetKind === 'open_pr';
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-3">
        <EditorField label="When the step ends">
          <SelectField value={mode} onChange={(e) => choose(e.target.value)}>
            <option value="complete">It completes</option>
            {!opensOrMerges && <option value="status">It reports a status</option>}
            {mode === 'verdict' && <option value="verdict">It gives a verdict (older form)</option>}
          </SelectField>
        </EditorField>
        {mode === 'status' && t.on_outcome ? (
          <>
            <TargetSelect
              label="On success"
              names={names}
              value={t.on_outcome.success}
              onChange={(success) => set({ on_outcome: { ...t.on_outcome!, success: success! } })}
            />
            <TargetSelect
              label="On failed"
              names={names}
              value={t.on_outcome.failed}
              onChange={(failed) => set({ on_outcome: { ...t.on_outcome!, failed: failed! } })}
            />
            <TargetSelect
              label="On blocked"
              names={names}
              value={t.on_outcome.blocked ?? { escalate: true }}
              onChange={(blocked) => set({ on_outcome: { ...t.on_outcome!, blocked } })}
            />
          </>
        ) : mode === 'verdict' ? (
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
        {step.targetKind === 'merge_gate' && (
          <TargetSelect
            label="If the pull request needs work"
            none="Stop and ask me"
            names={names.filter((n) => n !== step.name)}
            value={t.on_needs_work}
            onChange={(on_needs_work) => set({ on_needs_work })}
          />
        )}
      </div>
      {!opensOrMerges && <ReviewFields transition={t} set={set} />}
      {mode === 'status' && t.on_outcome && <ReportFields transition={t} set={set} />}
      {!opensOrMerges && step.targetKind !== 'parallel' && (
        <TestsGateFields transition={t} set={set} />
      )}
    </div>
  );
}
