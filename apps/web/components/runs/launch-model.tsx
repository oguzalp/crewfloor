'use client';
import { useState } from 'react';
import type { Runtime } from '@crewfloor/shared';
import { Field } from '../shell/common';
import { ModelCombobox } from '../agents/model-combobox';

type Row = Record<string, any>;

/**
 * The model of a launch, from the list of the agent's runtime and connection, or of the provider
 * without an agent. `launchFromForm` reads it as `model`; '' is the default. Give it a `key` of the
 * agent and provider, so a model of one is not sent to another.
 */
export function LaunchModel({ agent, provider }: { agent?: Row; provider: Runtime }) {
  const [model, setModel] = useState('');
  return (
    <Field label="Model">
      <ModelCombobox
        label="Model"
        className="select-trigger w-full"
        runtime={agent ? (agent.runtime as Runtime) : provider}
        connectionId={agent?.connectionId ?? null}
        value={model}
        emptyLabel={agent ? `Agent's model (${agent.model || 'default'})` : 'Provider default'}
        onChange={setModel}
      />
      <input type="hidden" name="model" value={model} />
    </Field>
  );
}
