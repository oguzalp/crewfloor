'use client';
import { useState } from 'react';
import { Field } from '../shell/common';
import { FormDialog } from '../shell/form-dialog';
import { useWorkspace } from '../shell/workspace';
import { LaunchFields } from '../runs/launch-fields';
import { launchFromForm } from '../runs/launch-body';
import { SelectField } from '../ui/select-field';
import { WebhookFields } from './webhook-fields';
import { newWebhookDraft, webhookBody } from './webhook-model';

/**
 * A plain schedule launches a prompt; a routine files a task for an agent at each occurrence. With
 * a webhook (#192) a message starts it, alone or beside the time pattern.
 */
export function ScheduleDialog({
  open,
  onClose,
  onWebhook,
}: {
  open: boolean;
  onClose: () => void;
  /** A schedule with an address was made; `secret` is null when you gave your own. */
  onWebhook: (id: string, secret: string | null) => void;
}) {
  const { snapshot, selectedProject, request } = useWorkspace();
  const [type, setType] = useState<'cron' | 'once' | 'routine' | 'webhook'>('cron');
  const [alsoWebhook, setAlsoWebhook] = useState(false);
  const [draft, setDraft] = useState(newWebhookDraft);
  const routine = type === 'routine';
  const timed = type === 'cron' || routine;
  const webhook = type === 'webhook' || (timed && alsoWebhook);
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Create a schedule"
      disabled={!snapshot.projects.length}
      onSubmit={async (form) => {
        const made = await request('/schedules', {
          name: form.get('name'),
          kind: routine ? 'cron' : type,
          cron: form.get('cron') ?? '',
          timezone: form.get('timezone'),
          ...(form.get('at') ? { at: new Date(String(form.get('at'))).toISOString() } : {}),
          launch: launchFromForm(form),
          ...(routine
            ? { taskTemplate: { title: form.get('taskTitle'), brief: form.get('prompt') } }
            : {}),
          confirm: form.get('confirm') === 'on',
          ...(webhook ? { webhook: webhookBody(draft) } : {}),
        });
        if (webhook) onWebhook(made.id, made.secret ?? null);
        setDraft(newWebhookDraft());
      }}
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
            <option value="webhook">When a message arrives</option>
          </SelectField>
        </Field>
        {type === 'webhook' ? (
          <input type="hidden" name="timezone" value="UTC" />
        ) : (
          <Field label="Timezone">
            <input
              name="timezone"
              defaultValue={Intl.DateTimeFormat().resolvedOptions().timeZone}
              required
            />
          </Field>
        )}
      </div>
      {type !== 'webhook' && (
        <Field label="Cron expression" hint="For example: 0 9 * * 1-5 runs at 09:00 on weekdays.">
          <input name="cron" defaultValue="0 9 * * 1-5" />
        </Field>
      )}
      {routine && (
        <Field label="Task title" hint="Each occurrence files this task for the agent below.">
          <input name="taskTitle" required placeholder="Daily triage" />
        </Field>
      )}
      {type !== 'webhook' && (
        <Field
          label="One-time date"
          hint="This input uses your browser’s local timezone; recurring jobs use the timezone above."
        >
          <input name="at" type="datetime-local" />
        </Field>
      )}
      {timed && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={alsoWebhook}
            onChange={(e) => setAlsoWebhook(e.target.checked)}
          />{' '}
          A message can start it too (webhook)
        </label>
      )}
      {webhook && (
        <>
          <WebhookFields draft={draft} onChange={setDraft} isNew />
          <p className="subtle text-sm">
            A schedule with a webhook needs an agent. Choose one below.
          </p>
        </>
      )}
      {(routine || webhook) && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="confirm" /> Ask me before each run
        </label>
      )}
      <LaunchFields data={snapshot} projectId={selectedProject || undefined} />
    </FormDialog>
  );
}
