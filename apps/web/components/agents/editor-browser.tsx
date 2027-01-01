import { useState } from 'react';
import { BROWSER_PLUGIN, BROWSER_PLUGIN_ID, type AgentBrowser } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Switch } from '../ui/switch';
import { PluginDetail } from '../skills/plugin-detail';
import { pluginOn } from '../skills/plugin-format';
import { useWorkspace } from '../shell/workspace';
import { ChromeMissing, StatusRow, useBrowserStatus } from './browser-status';
import { Section, type SectionProps } from './editor-field';

const modes: { value: AgentBrowser['mode']; title: string; text: string }[] = [
  { value: 'off', title: 'Off', text: 'The agent gets no browser.' },
  {
    value: 'own',
    title: 'Its own browser',
    text: 'A clean browser on the runner machine, without your accounts. Works on a server too. Each run gets its own, so several agents can test at the same time.',
  },
];

/** #285: whether the agent works with a browser, what that needs, and how free it is in it. */
export function BrowserSection({ form, set }: SectionProps) {
  const { browser } = form;
  const change = (patch: Partial<AgentBrowser>) => set({ browser: { ...browser, ...patch } });
  return (
    <Section id="agent-browser" title="Browser">
      <p className="mb-3 text-sm text-muted">
        Lets the agent open web pages, test them and take screenshots. You see the screenshots in
        the run.
      </p>
      <div role="radiogroup" aria-label="Browser" className="flex flex-col gap-2">
        {modes.map((m) => (
          <label
            key={m.value}
            className="flex items-start gap-3 rounded-control border border-line p-3 text-sm has-checked:border-accent"
          >
            <input
              type="radio"
              name="agent-browser"
              aria-label={m.title}
              className="mt-1 accent-accent"
              checked={browser.mode === m.value}
              onChange={() => change({ mode: m.value })}
            />
            <span>
              <strong className="block font-medium">{m.title}</strong>
              <span className="text-muted">{m.text}</span>
            </span>
          </label>
        ))}
      </div>
      {browser.mode === 'own' ? (
        <OwnBrowser form={form} change={change} />
      ) : (
        <StillHasPlugin form={form} />
      )}
    </Section>
  );
}

/** Off takes nothing away that the agent was given elsewhere, so that is said. */
function StillHasPlugin({ form }: Pick<SectionProps, 'form'>) {
  const { snapshot } = useWorkspace();
  const plugin = snapshot.hostPlugins.find((p) => p.name === BROWSER_PLUGIN && p.installed);
  if (form.runtime !== 'claude' || !plugin || !pluginOn(plugin, form)) return null;
  return (
    <p className="mt-2 text-xs text-muted">
      The Playwright plugin is on for this agent under Plugins, so it can still open a browser.
    </p>
  );
}

function OwnBrowser({
  form,
  change,
}: Pick<SectionProps, 'form'> & { change: (patch: Partial<AgentBrowser>) => void }) {
  const { withoutAsking, proof } = form.browser;
  return (
    <div className="mt-3 flex flex-col gap-4">
      <Needs runtime={form.runtime} />
      <SwitchRow
        label="Use the browser without asking"
        text={
          withoutAsking
            ? "Only for the browser. Running code in a page, uploading files and other outside tools still follow the agent's permissions."
            : "Each browser step follows the agent's permission for outside tools."
        }
        checked={withoutAsking}
        onChange={(on) => change({ withoutAsking: on })}
      />
      {/* An OpenRouter run has no folder to hand a file over from. */}
      {form.runtime !== 'openrouter' && (
        <SwitchRow
          label="Add proof to the task"
          text="At the end the agent adds the screenshots that show the result to the task's files."
          checked={proof}
          onChange={(on) => change({ proof: on })}
        />
      )}
    </div>
  );
}

function Needs({ runtime }: { runtime: string }) {
  const { reports, missing, plugin } = useBrowserStatus();
  const [installing, setInstalling] = useState(false);
  return (
    <div className="divide-y divide-line rounded-control border border-line">
      {runtime !== 'claude' ? (
        <StatusRow ok title="Playwright runs as an MCP server">
          Only Claude agents can use Claude plugins, so this agent gets the same browser this way.
        </StatusRow>
      ) : plugin ? (
        <StatusRow
          ok={plugin.enabled}
          title={`Playwright plugin is ${plugin.enabled ? 'installed' : 'turned off'}`}
        >
          {plugin.enabled
            ? 'The agent gets it with its browser; no other access is needed.'
            : 'Turn it on under Skills & Plugins.'}
        </StatusRow>
      ) : (
        <StatusRow
          ok={false}
          title="Playwright plugin is not installed yet"
          action={
            <Button type="button" variant="outline" size="sm" onClick={() => setInstalling(true)}>
              Install plugin
            </Button>
          }
        >
          By Microsoft, from Anthropic&apos;s plugin directory. It runs on the runner machine.
        </StatusRow>
      )}
      {missing.map((r) => (
        <ChromeMissing key={r.name} runner={r.name} install={r.install} />
      ))}
      {!missing.length &&
        (reports.length ? (
          <StatusRow ok title={`Chrome was found on ${reports.map((r) => r.name).join(', ')}`} />
        ) : (
          <StatusRow ok={false} title="No runner has said yet whether Chrome is there">
            It says so once it is online and up to date.
          </StatusRow>
        ))}
      {installing && (
        <PluginDetail
          op="install"
          pluginId={BROWSER_PLUGIN_ID}
          onClose={() => setInstalling(false)}
        />
      )}
    </div>
  );
}

function SwitchRow({
  label,
  text,
  checked,
  onChange,
}: {
  label: string;
  text: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-3 text-sm">
      <div className="min-w-0 flex-1">
        {label}
        <div className="text-xs text-muted">{text}</div>
      </div>
      <Switch aria-label={label} checked={checked} onChange={onChange} />
    </div>
  );
}
