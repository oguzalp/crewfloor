import { runtimeCatalog, type Runtime } from '@crewfloor/shared';
import { SelectField } from '../ui/select-field';

/**
 * The model for the next message; '' = the agent's model. Claude and Codex pick from the runtime
 * catalog, OpenRouter takes free text with suggestions.
 */
export function ModelPicker({
  runtime,
  agentModel,
  value,
  onChange,
  suggestions = [],
}: {
  runtime: Runtime;
  agentModel: string;
  value: string;
  onChange: (model: string) => void;
  suggestions?: string[];
}) {
  const own = `Agent's model (${agentModel || 'default'})`;
  const models = runtimeCatalog[runtime].models;
  if (models)
    return (
      <SelectField
        aria-label="Model"
        className="select-chip"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{own}</option>
        {models
          .filter((m) => m)
          .map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
      </SelectField>
    );
  const options = [...new Set(['openrouter/auto', agentModel, ...suggestions])].filter(Boolean);
  return (
    <>
      <input
        aria-label="Model"
        className="select-chip"
        list="chat-models"
        placeholder={own}
        value={value}
        onChange={(e) => onChange(e.target.value.trim())}
      />
      <datalist id="chat-models">
        {options.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
    </>
  );
}
