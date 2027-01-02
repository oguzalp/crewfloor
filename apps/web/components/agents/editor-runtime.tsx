import { runtimeCatalog, type Runtime } from '@crewfloor/shared';
import { runtimeLabel, runtimes } from './runtimes';

export { runtimeLabel, runtimes };
import { useWorkspace } from '../shell/workspace';
import { applyRuntime, type FormContext } from './agent-form';
import { EditorField, Section, type SectionProps } from './editor-field';
import { SelectField } from '../ui/select-field';
import { ModelCombobox } from './model-combobox';
import { AcpAgentField } from './editor-acp';

/** `runtimeLabel` bound to the workspace's connections. */
export function useRuntimeLabel() {
  const { snapshot } = useWorkspace();
  return (agent: { runtime?: string; connectionId?: string | null }) =>
    runtimeLabel(agent, snapshot.connections);
}

const connectionNotes: Record<string, string> = {
  anthropic_key: 'Uses this Anthropic API key, resolved on the runner host at run start.',
  openrouter_key: 'OpenRouter with the Claude Agent SDK supports Anthropic models only.',
  claude_local_login: 'Your own Claude Code sign-in on the runner host; costs are estimates.',
  codex_local_login: 'Your own Codex sign-in on the runner host; costs are estimates.',
};
const acpNotes: Record<string, string> = {
  openrouter_key:
    'Passed to the agent as OPENROUTER_API_KEY; models are named openrouter/<model id>.',
  anthropic_key: 'Passed to the agent as ANTHROPIC_API_KEY; models are named anthropic/<model id>.',
};
const noteFor = (runtime: Runtime, kind: string | undefined) =>
  runtime === 'openrouter'
    ? 'No file system or shell: runs on OpenRouter with the granted MCP tools only.'
    : runtime === 'acp'
      ? ((kind && acpNotes[kind]) ??
        "No connection: the agent's own sign-in and config on the runner host.")
      : kind
        ? connectionNotes[kind]
        : 'No connection: runs on the installed CLI with your own sign-in on the runner host.';

export function RuntimeSection({ form, set, errors }: SectionProps) {
  const { snapshot } = useWorkspace();
  const catalog = runtimeCatalog[form.runtime];
  const kinds: string[] = catalog.connections;
  const connections = snapshot.connections.filter((c) => kinds.includes(c.kind));
  const chosen = connections.find((c) => c.id === form.connectionId);
  return (
    <Section id="agent-runtime" title="Runtime and model">
      <div
        role="radiogroup"
        aria-label="Runtime"
        className="mb-4 grid grid-cols-2 gap-2 @2xl:grid-cols-4"
      >
        {(Object.keys(runtimes) as Runtime[]).map((r) => (
          <button
            key={r}
            type="button"
            role="radio"
            aria-checked={form.runtime === r}
            onClick={() =>
              r !== form.runtime &&
              set(
                applyRuntime(form, r, {
                  connections: snapshot.connections as FormContext['connections'],
                  permissionDefaults: snapshot.settings.permissionDefaults,
                }),
              )
            }
            className="rounded-card border border-line p-3 text-left aria-checked:border-accent"
          >
            <strong className="block text-sm">{runtimes[r].label}</strong>
            <small className="text-xs text-muted">{runtimes[r].description}</small>
          </button>
        ))}
      </div>
      {form.runtime === 'acp' && <AcpAgentField form={form} set={set} errors={errors} />}
      <div className="form-grid">
        <EditorField
          label="Connection"
          error={errors.connectionId}
          hint={noteFor(form.runtime, chosen?.kind)}
        >
          <SelectField
            value={form.connectionId ?? ''}
            onChange={(e) => set({ connectionId: e.target.value || null })}
          >
            <option value="">None</option>
            {connections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </SelectField>
        </EditorField>
        <EditorField label="Model" error={errors.model}>
          <ModelCombobox
            label="Model"
            runtime={form.runtime}
            connectionId={form.connectionId}
            value={form.model}
            emptyLabel={form.runtime === 'openrouter' ? undefined : 'Runtime default'}
            onChange={(model) => set({ model })}
          />
        </EditorField>
        <EditorField
          label="Max parallel runs"
          error={errors.maxConcurrentRuns}
          hint="Further runs for this agent wait as agent busy"
        >
          <input
            type="number"
            min={1}
            max={8}
            value={form.maxConcurrentRuns}
            onChange={(e) => set({ maxConcurrentRuns: Number(e.target.value) })}
          />
        </EditorField>
        {catalog.efforts.length > 0 && (
          <EditorField label="Effort" error={errors.effort}>
            <SelectField
              value={form.effort ?? ''}
              onChange={(e) => set({ effort: e.target.value || null })}
            >
              <option value="">Auto</option>
              {catalog.efforts.map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </SelectField>
          </EditorField>
        )}
      </div>
    </Section>
  );
}
