'use client';
import { Pencil, X } from 'lucide-react';
import { Button } from '../ui/button';
import { routesOf } from './workflow-edges';
import type { StepRow } from './workflow-form';
import { targetText } from './step-summary';

const KIND: Record<string, string> = {
  agent: 'Agent',
  role: 'Role',
  merge_gate: 'Merge gate',
  branch: 'Branch',
};

/** #129: a read-only summary of the step clicked on the diagram. */
export function StepDetails(props: {
  step: StepRow;
  subtitle: string;
  onClose: () => void;
  onEdit: () => void;
}) {
  const { step } = props;
  const tests = step.transition.require_tests;
  const prompt = step.promptTemplate.split('\n').slice(0, 6).join('\n');
  const runsAgent = step.targetKind === 'agent' || step.targetKind === 'role';
  return (
    <aside
      aria-label={`Step ${step.name} details`}
      className="panel flex flex-col gap-3 p-4 text-sm"
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-md font-medium">{step.name}</h2>
          <p className="text-muted">
            {KIND[step.targetKind] ?? step.targetKind} · {props.subtitle}
          </p>
        </div>
        <Button size="icon" variant="ghost" aria-label="Close details" onClick={props.onClose}>
          <X size={15} />
        </Button>
      </div>
      {step.approvalBefore && <p>Asks for approval before it starts.</p>}
      <div>
        <h3 className="text-xs text-muted">Routes</h3>
        <ul className="mt-1 flex flex-col gap-1">
          {routesOf(step.transition).map((r, i) => (
            <li key={i}>
              {r.label ? (
                <span className={`flow-tone-${r.tone} font-medium`}>{r.label}</span>
              ) : (
                'Done'
              )}{' '}
              → {targetText(r.to)}
            </li>
          ))}
        </ul>
      </div>
      {tests && (
        <div>
          <h3 className="text-xs text-muted">Tests gate</h3>
          <p>
            {tests.allow_failed ? 'Failures allowed' : 'No failures'}
            {tests.min_coverage !== undefined && ` · coverage ≥ ${tests.min_coverage}%`}
            {tests.suites?.length ? ` · suites: ${tests.suites.join(', ')}` : ''}
          </p>
        </div>
      )}
      {runsAgent && prompt && (
        <div>
          <h3 className="text-xs text-muted">Prompt</h3>
          <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-panel-2 p-2 font-mono text-xs">
            {prompt}
          </pre>
        </div>
      )}
      <Button variant="outline" className="self-start" onClick={props.onEdit}>
        <Pencil size={14} /> Edit step
      </Button>
    </aside>
  );
}
