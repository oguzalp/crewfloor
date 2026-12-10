import Link from 'next/link';
import { useWorkspace } from '../shell/workspace';
import { pluginOn, pluginSource, togglePlugin } from '../skills/plugin-format';
import { Section, type SectionProps } from './editor-field';

const sourceLabel = { agent: 'this agent', department: 'department', global: 'all agents' };

/** Every installed host plugin with where the agent gets it and an on/off switch (#144). */
export function PluginsSection({ form, set, errors }: SectionProps) {
  const { snapshot } = useWorkspace();
  const plugins = snapshot.hostPlugins.filter((p) => p.installed);
  return (
    <Section id="agent-plugins" title="Plugins">
      {form.runtime !== 'claude' ? (
        <p className="text-sm text-faint">Host plugins load in Claude agents only.</p>
      ) : !plugins.length ? (
        <p className="text-sm text-faint">
          No host plugins found — see <Link href="/skills">Skills & Plugins</Link>.
        </p>
      ) : (
        plugins.map((p) => {
          const source = pluginSource(p, form);
          const on = pluginOn(p, form);
          return (
            <label
              key={p.id}
              className="mb-2 flex items-center justify-between gap-3 text-sm"
              data-testid="agent-plugin"
            >
              <span className="min-w-0">
                <span className="font-mono">{p.name}</span>{' '}
                <small className="text-xs text-muted">
                  {!p.enabled
                    ? 'off for all agents'
                    : source
                      ? `from ${sourceLabel[source]}`
                      : p.heavy
                        ? 'heavy, needs a grant'
                        : 'not granted'}
                </small>
              </span>
              <input
                type="checkbox"
                role="switch"
                aria-label={`Use plugin ${p.name}`}
                className="size-3.5 shrink-0 accent-accent"
                checked={on}
                disabled={!p.enabled}
                onChange={() => set(togglePlugin(p, form))}
              />
            </label>
          );
        })
      )}
      {(errors.pluginIds || errors.disabledPluginIds) && (
        <small className="error-text">{errors.pluginIds || errors.disabledPluginIds}</small>
      )}
    </Section>
  );
}
