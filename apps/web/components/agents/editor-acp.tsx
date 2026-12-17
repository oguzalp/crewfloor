import { acpAgents, type AcpAgent } from '@crewfloor/shared';
import { EditorField, type SectionProps } from './editor-field';
import { SelectField } from '../ui/select-field';

/** #114: which ACP agent runs, and what it can do while its refusals are not proven binding. */
export function AcpAgentField({ form, set, errors }: SectionProps) {
  const chosen = form.acpAgent ? acpAgents[form.acpAgent] : null;
  const hint = chosen
    ? `Runs "${form.acpAgent} acp" on the runner host; install it there first.` +
      (chosen.unattended ? '' : ' Attended only: unattended workflow steps cannot use it yet.')
    : undefined;
  return (
    <div className="form-row">
      <EditorField label="ACP agent" error={errors.acpAgent} hint={hint}>
        <SelectField
          aria-label="ACP agent"
          value={form.acpAgent ?? ''}
          onChange={(e) => set({ acpAgent: (e.target.value || null) as AcpAgent | null })}
        >
          {(Object.keys(acpAgents) as AcpAgent[]).map((id) => (
            <option key={id} value={id}>
              {acpAgents[id].label}
            </option>
          ))}
        </SelectField>
      </EditorField>
    </div>
  );
}
