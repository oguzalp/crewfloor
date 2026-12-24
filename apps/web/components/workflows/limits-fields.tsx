'use client';
import { handoffsShort } from '@crewfloor/shared';
import { EditorField } from '../agents/editor-field';
import type { WorkflowForm } from './workflow-form';

/** How often a task may go back, and how many hand-offs it may take in all. */
export function LimitsFields({
  form,
  set,
  errors,
}: {
  form: WorkflowForm;
  set: (patch: Partial<WorkflowForm>) => void;
  errors: Record<string, string>;
}) {
  // #178: a merge step's way back takes several hand-offs per round.
  const needed = handoffsShort(form.steps, form.loopLimit, form.maxDepth);
  return (
    <>
      <EditorField label="Loop limit" error={errors.loopLimit} hint="Times a step may go back">
        <input
          type="number"
          min={1}
          max={10}
          value={form.loopLimit}
          onChange={(e) => set({ loopLimit: Number(e.target.value) })}
        />
      </EditorField>
      <EditorField
        label="Hand-off limit"
        error={errors.maxDepth}
        hint={
          needed
            ? `Too low: going back from the merge ${form.loopLimit}× takes up to ${needed} hand-offs`
            : undefined
        }
      >
        <input
          type="number"
          min={1}
          max={50}
          value={form.maxDepth}
          onChange={(e) => set({ maxDepth: Number(e.target.value) })}
        />
      </EditorField>
    </>
  );
}
