'use client';
import { useState } from 'react';
import Link from 'next/link';
import { agentNameMaxLength } from '@crewfloor/shared';
import { Field } from '../shell/common';
import { FormDialog } from '../shell/form-dialog';
import { useWorkspace } from '../shell/workspace';
import type { FormContext } from './agent-form';
import type { AgentRow } from './agent-editor';
import {
  defaultNames,
  hireChoices,
  hirePlan,
  missingConnections,
  type SavedTemplate,
} from './hire-plan';
import { SelectField } from '../ui/select-field';

/** DESIGN#agents: hire one template or a department pack; names, connection check, create. */
export function HireDialog({ onClose }: { onClose: () => void }) {
  const { snapshot, request } = useWorkspace();
  const saved = snapshot.agentTemplates as SavedTemplate[];
  const ctx = {
    departments: snapshot.departments,
    skills: snapshot.skills,
    connections: snapshot.connections,
    mcpServers: snapshot.mcpServers,
    permissionDefaults: snapshot.settings.permissionDefaults,
    commandRuleDefaults: snapshot.settings.commandRuleDefaults,
  } as FormContext;
  const agents = snapshot.agents as AgentRow[];
  const planFor = (choice: string) => hirePlan(choice, saved, ctx);
  const [choice, setChoice] = useState('template:developer');
  const [names, setNames] = useState(() => defaultNames(planFor(choice).slots, agents));
  const plan = planFor(choice);
  const missing = missingConnections(plan.slots, ctx.connections);
  const choose = (next: string) => {
    setChoice(next);
    setNames(defaultNames(planFor(next).slots, agents));
  };

  return (
    <FormDialog
      open
      onClose={onClose}
      title="Hire from a template"
      submitLabel={plan.slots.length > 1 ? `Hire ${plan.slots.length} agents` : 'Hire agent'}
      message="Hired"
      onSubmit={() =>
        request('/agents/hire', {
          department: plan.department,
          agents: plan.slots.map((slot, i) => slot.build(names[i] ?? '')),
        })
      }
    >
      <Field
        label="Template"
        hint={plan.department ? `Creates the ${plan.department} department if missing.` : undefined}
      >
        <SelectField value={choice} onChange={(e) => choose(e.target.value)}>
          {hireChoices(saved).map((g) => (
            <optgroup key={g.group} label={g.group}>
              {g.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </optgroup>
          ))}
        </SelectField>
      </Field>
      {plan.slots.map((slot, i) => (
        <Field key={`${choice}-${i}`} label={`Name of ${slot.label}`}>
          <input
            required
            maxLength={agentNameMaxLength}
            value={names[i] ?? ''}
            onChange={(e) => setNames((n) => n.map((x, j) => (j === i ? e.target.value : x)))}
          />
        </Field>
      ))}
      {missing.length > 0 && (
        <div className="alert" role="status">
          <span>
            No connection for {missing.join(', ')} yet; add one in{' '}
            <Link href="/settings/connections" onClick={onClose} className="underline">
              Settings
            </Link>
            .
          </span>
        </div>
      )}
    </FormDialog>
  );
}
