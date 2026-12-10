'use client';
import { useState } from 'react';
import { Field } from '../shell/common';
import { FormDialog } from '../shell/form-dialog';
import { useWorkspace } from '../shell/workspace';
import { LaunchFields } from '../runs/launch-fields';
import { launchFromForm } from '../runs/launch-body';
import { SelectField } from '../ui/select-field';

/** A plain schedule launches a prompt; a routine files a task for an agent at each occurrence. */
export function ScheduleDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { snapshot, selectedProject, request } = useWorkspace();
  const [type, setType] = useState<'cron' | 'once' | 'routine'>('cron');
  const routine = type === 'routine';
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Create a schedule"
      disabled={!snapshot.projects.length}
      onSubmit={(form) =>
        request('/schedules', {
          name: form.get('name'),
          kind: routine ? 'cron' : type,
          cron: form.get('cron'),
          timezone: form.get('timezone'),
          ...(form.get('at') ? { at: new Date(String(form.get('at'))).toISOString() } : {}),
          launch: launchFromForm(form),
          ...(routine
            ? {
                taskTemplate: { title: form.get('taskTitle'), brief: form.get('prompt') },
                confirm: form.get('confirm') === 'on',
              }
            : {}),
        })
      }
    >
      <Field label="Schedule name">
        <input name="name" required placeholder="Morning code review" />
      </Field>
      <div className="form-row">
        <Field label="Type">
          <SelectField
            name="kind"
            value={type}
            onChange={(e) => setType(e.target.value as typeof type)}
          >
            <option value="cron">Recurring cron</option>
            <option value="once">One-time</option>
            <option value="routine">Routine for an agent</option>
          </SelectField>
        </Field>
        <Field label="Timezone">
          <input
            name="timezone"
            defaultValue={Intl.DateTimeFormat().resolvedOptions().timeZone}
            required
          />
        </Field>
      </div>
      <Field label="Cron expression" hint="For example: 0 9 * * 1-5 runs at 09:00 on weekdays.">
        <input name="cron" defaultValue="0 9 * * 1-5" />
      </Field>
      {routine && (
        <>
          <Field label="Task title" hint="Each occurrence files this task for the agent below.">
            <input name="taskTitle" required placeholder="Daily triage" />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="confirm" /> Ask me before each run
          </label>
        </>
      )}
      <Field
        label="One-time date"
        hint="This input uses your browser’s local timezone; recurring jobs use the timezone above."
      >
        <input name="at" type="datetime-local" />
      </Field>
      <LaunchFields data={snapshot} projectId={selectedProject || undefined} />
    </FormDialog>
  );
}
