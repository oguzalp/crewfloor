import { EditorField } from '../agents/editor-field';
import { SelectField } from '../ui/select-field';
import type { WorkflowForm } from './workflow-form';

/** The per-workflow autonomous-loop switch: steps never wait for a person while it is on. */
export function UnattendedField(props: {
  form: Pick<WorkflowForm, 'unattended' | 'maxDenials' | 'permissionReview'>;
  set: (patch: Partial<WorkflowForm>) => void;
  error?: string;
}) {
  const { form, set } = props;
  return (
    <>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 size-3.5 accent-accent"
          checked={form.unattended}
          onChange={(e) => set({ unattended: e.target.checked })}
        />
        <span>
          Run unattended (autonomous loop)
          <small className="block text-xs text-muted">
            Steps never wait for you: agents decide instead of asking questions, permissions set to
            Ask are refused, and a step that ends without its status is asked to finish in the same
            session. A step that keeps hitting refused actions stops as blocked.
          </small>
        </span>
      </label>
      {form.unattended && (
        <>
          <EditorField
            label="Stop after refused actions"
            error={props.error}
            hint="An unattended step that has this many actions refused stops as blocked"
          >
            <input
              type="number"
              min={1}
              max={50}
              value={form.maxDenials}
              onChange={(e) => set({ maxDenials: Number(e.target.value) })}
            />
          </EditorField>
          <EditorField
            label="When an action needs approval"
            hint="Auto mode applies to Claude agents on supported models; the agent's denied categories stay denied, and other runtimes refuse"
          >
            <SelectField
              value={form.permissionReview}
              onChange={(e) =>
                set({ permissionReview: e.target.value as WorkflowForm['permissionReview'] })
              }
            >
              <option value="deny">Refuse it</option>
              <option value="auto">Let Claude&apos;s auto mode decide</option>
            </SelectField>
          </EditorField>
        </>
      )}
    </>
  );
}
