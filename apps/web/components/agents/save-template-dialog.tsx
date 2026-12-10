'use client';
import { Field } from '../shell/common';
import { FormDialog } from '../shell/form-dialog';
import { useWorkspace } from '../shell/workspace';

/** Saves the agent's settings, without its name, as a template for "Hire from a template". */
export function SaveTemplateDialog({
  agent,
  onClose,
}: {
  agent: { id: string; name: string; role: string };
  onClose: () => void;
}) {
  const { request } = useWorkspace();
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`Save ${agent.name} as a template`}
      submitLabel="Save template"
      message="Template saved"
      onSubmit={(form) =>
        request('/agent-templates', {
          agentId: agent.id,
          name: form.get('name'),
          description: form.get('description'),
        })
      }
    >
      <Field label="Template name">
        <input name="name" required maxLength={100} defaultValue={agent.role} />
      </Field>
      <Field label="Description">
        <input name="description" maxLength={500} />
      </Field>
    </FormDialog>
  );
}
