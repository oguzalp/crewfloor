'use client';
import { Field } from '../shell/common';
import { FormDialog } from '../shell/form-dialog';
import { useWorkspace } from '../shell/workspace';
import { MarkdownEditor } from '../ui/markdown-editor';
import { SelectField } from '../ui/select-field';

export function GoalDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { request, snapshot, selectedProject } = useWorkspace();
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="New goal"
      onSubmit={(form) =>
        request('/goals', {
          title: form.get('title'),
          description: form.get('description'),
          targetDate: form.get('targetDate') || null,
          projectId: form.get('projectId') || undefined,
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
        <Field label="Project" hint="The goal’s tasks run here.">
          <SelectField
            name="projectId"
            aria-label="Project"
            defaultValue={selectedProject ?? snapshot.projects[0].id}
            required
          >
            {snapshot.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </SelectField>
        </Field>
      )}
      <Field label="Target date">
        <input name="targetDate" type="date" />
      </Field>
    </FormDialog>
  );
}
