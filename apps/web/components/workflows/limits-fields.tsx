'use client';
import { handoffsNeeded, handoffsShort } from '@crewfloor/shared';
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
  const needed = handoffsNeeded(form.steps, form.loopLimit);
  const short = handoffsShort(form.steps, form.loopLimit, form.maxDepth);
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
          short
            ? `Too low: this workflow takes up to ${short} hand-offs`
            : `Empty = automatic, now ${needed}`
        }
      >
        <input
          type="number"
          min={1}
          max={50}
          placeholder={String(needed)}
          value={form.maxDepth ?? ''}
          onChange={(e) => set({ maxDepth: e.target.value ? Number(e.target.value) : null })}
        />
      </EditorField>
    </>
  );
}
