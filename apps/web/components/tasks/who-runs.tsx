'use client';
import { Field } from '../shell/common';
import { projectAgents } from '../shell/lib/project-scope';
import { useWorkspace } from '../shell/workspace';
import { SelectField } from '../ui/select-field';

type Row = Record<string, any>;

/** Who does the tasks: one of the project's workflows, or one agent when it has none (#222). */
export function WhoRuns({ workflows, projectId }: { workflows: Row[]; projectId: string }) {
  const { snapshot } = useWorkspace();
  if (workflows.length)
    return (
      <div className="form-row">
        <Field label="Workflow">
          <SelectField
            // Remount when the project changes, so its first workflow is picked.
            key={workflows.map((w) => w.id).join()}
            name="workflowId"
            aria-label="Workflow"
            required
          >
            {workflows.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </SelectField>
        </Field>
        <Field label="Parallel limit">
          <input name="maxParallel" type="number" min={1} max={10} defaultValue={2} required />
        </Field>
      </div>
    );
  const agents = projectAgents(snapshot.agents, projectId).filter((a) => a.role !== 'ceo');
  return (
    <>
      <p className="text-label text-muted">
        This project has no workflow yet, so one agent does the tasks, one by one. There is no
        review or merge step: finished tasks wait for you under “Ready for review”.
      </p>
      <Field
        label="Agent"
        hint={agents.length ? undefined : 'No agent yet. Create one on the Agents page first.'}
      >
        <SelectField name="agentId" aria-label="Agent" defaultValue="" required>
          <option value="" disabled>
            Choose an agent
          </option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </SelectField>
      </Field>
    </>
  );
}
