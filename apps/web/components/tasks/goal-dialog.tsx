'use client';
import { Field } from '../shell/common';
import { FormDialog } from '../shell/form-dialog';
import { FormProjectField } from '../shell/project-field';
import { projectFromForm } from '../shell/lib/project-scope';
import { useWorkspace } from '../shell/workspace';
import { MarkdownEditor } from '../ui/markdown-editor';

export function GoalDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { request, snapshot } = useWorkspace();
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="New goal"
      onSubmit={async (form) =>
        request('/goals', {
          title: form.get('title'),
          description: form.get('description'),
          targetDate: form.get('targetDate') || null,
          projectId: snapshot.projects.length ? projectFromForm(form) : undefined,
        })
      }
    >
      <Field label="Goal title">
        <input name="title" required placeholder="What should the company achieve?" />
      </Field>
      <Field label="Why it matters">
        <MarkdownEditor
          name="description"
          rows={3}
          placeholder="Agents see this with their task."
        />
      </Field>
      {snapshot.projects.length > 0 && (
        <FormProjectField hint="The project chosen in the top bar. The goal’s tasks run here." />
      )}
      <Field label="Target date">
        <input name="targetDate" type="date" />
      </Field>
    </FormDialog>
  );
}
