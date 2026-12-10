'use client';
import { Field } from '../shell/common';
import { FormDialog } from '../shell/form-dialog';
import { useWorkspace } from '../shell/workspace';
import { SelectField } from '../ui/select-field';
import { liveRunners } from './runners';
import { useRunners } from './use-runners';

// Ported from the classic "Connect a project" dialog.
export function ProjectDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { request } = useWorkspace();
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Connect a project"
      onSubmit={(form) =>
        request('/projects', {
          name: form.get('name'),
          path: form.get('path'),
          // Absent (one runner): the API binds the default runner.
          runnerId: form.get('runnerId') || undefined,
        })
      }
    >
      <Field label="Project name">
        <input name="name" required placeholder="My application" />
      </Field>
      <Field
        label="Absolute path"
        hint="The host validates this path against PROJECT_ROOTS before execution."
      >
        <input name="path" required placeholder="/Users/you/Projects/my-app" />
      </Field>
      <RunnerField />
    </FormDialog>
  );
}

/** Mounted only while the dialog is open, so the shell does not fetch runners on every page. */
function RunnerField() {
  const runners = liveRunners(useRunners().runners ?? []);
  if (runners.length < 2) return null;
  return (
    <Field label="Runner" hint="The machine whose runner works in this folder.">
      <SelectField name="runnerId" defaultValue={runners.find((r) => r.isDefault)?.id}>
        {runners.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      </SelectField>
    </Field>
  );
}
