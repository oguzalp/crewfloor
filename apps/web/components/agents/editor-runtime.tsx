import { runtimeCatalog, type Runtime } from '@crewfloor/shared';
import { useWorkspace } from '../shell/workspace';
import { applyRuntime, type FormContext } from './agent-form';
import { EditorField, Section, type SectionProps } from './editor-field';
import { SelectField } from '../ui/select-field';

export const runtimes: Record<Runtime, { label: string; description: string }> = {
  claude: {
    label: 'Claude Agent SDK',
    description: 'Coding agents: files, Bash, git, subagents, hooks, MCP.',
  },
  codex: {
    label: 'Codex CLI',
    description: 'Code with OpenAI Codex; its own sandbox and approvals.',
  },
  openrouter: {
    label: 'OpenRouter',
    description: 'Any catalog model; tool calling and MCP for non-coding work.',
  },
};

const connectionNotes: Record<string, string> = {
  anthropic_key: 'Uses this Anthropic API key, resolved on the runner host at run start.',
  openrouter_key: 'OpenRouter with the Claude Agent SDK supports Anthropic models only.',
  claude_local_login: 'Your own Claude Code CLI on this machine only; costs are estimates.',
  codex_local_login: 'Your own Codex CLI on this machine only; costs are estimates.',
};
const noteFor = (runtime: Runtime, kind: string | undefined) =>
  runtime === 'openrouter'
    ? 'No file system or shell: runs on OpenRouter with the granted MCP tools only.'
    : kind
      ? connectionNotes[kind]
      : 'No connection: runs on the installed CLI with your own sign-in, on this machine only.';

export function RuntimeSection({ form, set, errors }: SectionProps) {
  const { snapshot } = useWorkspace();
  const catalog = runtimeCatalog[form.runtime];
  const kinds: string[] = catalog.connections;
  const connections = snapshot.connections.filter((c) => kinds.includes(c.kind));
  const chosen = connections.find((c) => c.id === form.connectionId);
  return (
    <Section id="agent-runtime" title="Runtime and model">
      <div role="radiogroup" aria-label="Runtime" className="mb-4 grid grid-cols-3 gap-2">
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
      <div className="form-row">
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
          {catalog.models ? (
            <SelectField value={form.model} onChange={(e) => set({ model: e.target.value })}>
              {catalog.models.map((m) => (
                <option key={m} value={m}>
                  {m || 'Runtime default'}
                </option>
              ))}
            </SelectField>
          ) : (
            <>
              <input
                value={form.model}
                list="openrouter-models"
                onChange={(e) => set({ model: e.target.value })}
              />
              <datalist id="openrouter-models">
                <option value="openrouter/auto" />
              </datalist>
            </>
          )}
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
