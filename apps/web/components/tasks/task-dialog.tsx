'use client';
import { Field } from '../shell/common';
import { FormDialog } from '../shell/form-dialog';
import { useWorkspace } from '../shell/workspace';
import { MarkdownEditor } from '../ui/markdown-editor';

type Row = Record<string, any>;

// Ported from the classic "New task" dialog; with `task` it edits a local task's brief.
export function TaskDialog({
  open,
  onClose,
  task,
}: {
  open: boolean;
  onClose: () => void;
  task?: Row | null;
}) {
  const { request } = useWorkspace();
  return (
    <FormDialog
      // Remount per task so the fields start from its current brief.
      key={task?.id ?? 'new'}
      open={open}
      onClose={onClose}
      title={task ? 'Edit task' : 'New task'}
      onSubmit={(form) => {
        const body = { title: form.get('title'), description: form.get('description') };
        return task ? request(`/tasks/${task.id}`, body, 'PATCH') : request('/tasks', body);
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
    </FormDialog>
  );
}
