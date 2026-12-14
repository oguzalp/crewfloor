import type { Runtime } from '@crewfloor/shared';
import { ModelCombobox } from '../agents/model-combobox';

/**
 * The model for the next message; '' = the agent's model. Searches the provider's live list for
 * the agent's runtime and connection (#103); any typed id can be used.
 */
export function ModelPicker({
  runtime,
  connectionId,
  agentModel,
  value,
  onChange,
}: {
  runtime: Runtime;
  connectionId: string | null;
  agentModel: string;
  value: string;
  onChange: (model: string) => void;
}) {
  return (
    <ModelCombobox
      label="Model"
      className="select-chip select-trigger"
      runtime={runtime}
      connectionId={connectionId}
      value={value}
      emptyLabel={`Agent's model (${agentModel || 'default'})`}
      onChange={onChange}
    />
  );
}
