'use client';
import { ChevronRight } from 'lucide-react';
import type { InstanceRow } from './instance-model';
import type { StepRow } from './workflow-form';

/** The steps in order with how many open tasks are at each; picking one shows only its tasks. */
export function StepStrip(props: {
  steps: StepRow[];
  subtitle: (step: StepRow) => string;
  instances: InstanceRow[];
  picked: string | null;
  onPick: (stepId: string | null) => void;
}) {
  return (
    <ol aria-label="Steps" className="flex flex-wrap items-center gap-y-2">
      {props.steps.map((s, i) => {
        const here = props.instances.filter((x) => x.currentStepId === s.id).length;
        const on = props.picked === s.id;
        return (
          <li key={s.id} aria-current={here ? 'step' : undefined} className="flex items-center">
            {i > 0 && <ChevronRight size={14} aria-hidden className="mx-1 text-faint" />}
            <button
              type="button"
              className="step-chip"
              aria-pressed={on}
              onClick={() => props.onPick(on ? null : s.id)}
            >
              <span>{s.name}</span>
              <span className="step-chip-who">{props.subtitle(s)}</span>
              {here > 0 && (
                <span className="step-chip-count" title={`${here} open here`}>
                  {here}
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ol>
  );
}
