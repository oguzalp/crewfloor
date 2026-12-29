'use client';
import { Field } from '../shell/common';
import { FormDialog } from '../shell/form-dialog';
import { tasksInProject } from '../shell/lib/project-scope';
import { useWorkspace } from '../shell/workspace';
import { SelectField } from '../ui/select-field';
import { MarkdownEditor } from '../ui/markdown-editor';
import { priorityOptions } from './task-priority';

type Row = Record<string, any>;

// Ported from the classic "New task" dialog; with `task` it edits any task's brief (#93).
export function TaskDialog({
  open,
  onClose,
  task,
  goalId = '',
}: {
  open: boolean;
  onClose: () => void;
  task?: Row | null;
  /** The goal a new task starts in; an existing task's goal is changed in its drawer. */
  goalId?: string;
}) {
  const { request, snapshot, selectedProject } = useWorkspace();
  const { goals } = tasksInProject(snapshot, selectedProject);
  return (
    <FormDialog
      // Remount per task so the fields start from its current brief.
      key={task?.id ?? 'new'}
      open={open}
      onClose={onClose}
      title={task ? 'Edit task' : 'New task'}
      onSubmit={(form) => {
        const labels = String(form.get('labels') ?? '')
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean);
        const body = { title: form.get('title'), description: form.get('description'), labels };
        return task
          ? request(`/tasks/${task.id}`, body, 'PATCH')
          : request('/tasks', {
              ...body,
              priority: form.get('priority'),
              goalId: form.get('goalId') || undefined,
            });
      }}
    >
      <Field label="Task title">
        <input
          name="title"
          required
          maxLength={200}
          defaultValue={task?.title}
          placeholder="What needs to get done?"
        />
      </Field>
      <Field label="Context and acceptance criteria">
        <MarkdownEditor
          name="description"
          rows={6}
          defaultValue={task?.description}
          placeholder="Describe the outcome you’re looking for. Markdown works: lists, checkboxes, code."
        />
      </Field>
      {!task && (
        <Field label="Priority">
          <SelectField name="priority" aria-label="Priority" defaultValue="none">
            {priorityOptions}
          </SelectField>
        </Field>
      )}
      {!task && goals.length > 0 && (
        <Field label="Goal">
          <SelectField name="goalId" aria-label="Goal" defaultValue={goalId}>
            <option value="">No goal</option>
            {goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.title}
              </option>
            ))}
          </SelectField>
        </Field>
      )}
      <Field label="Labels">
        <input
          name="labels"
          defaultValue={(task?.labels ?? []).join(', ')}
          placeholder="Comma separated, e.g. ready, needs-scoping"
        />
      </Field>
    </FormDialog>
  );
}
