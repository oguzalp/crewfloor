'use client';
import type { ReactNode } from 'react';
import { CircleCheck, TriangleAlert } from 'lucide-react';
import {
  BROWSER_PLUGIN,
  browserReportSchema,
  type AgentInput,
  type Runner,
} from '@crewfloor/shared';
import { useRunners } from '../settings/use-runners';
import { liveRunners } from '../settings/runners';
import { useWorkspace } from '../shell/workspace';

/** The online runners that have told whether Chrome is there; an older runner does not say. */
function browserReports(runners: Runner[]) {
  return liveRunners(runners)
    .filter((r) => r.online)
    .flatMap((r) => {
      const report = browserReportSchema.safeParse(r.providers.browser);
      return report.success ? [{ name: r.name, ...report.data }] : [];
    });
}

/** #285: what an agent's own browser needs on the runner machines, and what of it is missing. */
export function useBrowserStatus() {
  const { snapshot } = useWorkspace();
  const reports = browserReports(useRunners().runners ?? []);
  const plugin = snapshot.hostPlugins.find((p) => p.name === BROWSER_PLUGIN && p.installed);
  return { reports, missing: reports.filter((r) => !r.ready), plugin };
}

export function StatusRow({
  ok,
  title,
  children,
  action,
}: {
  ok: boolean;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  const Icon = ok ? CircleCheck : TriangleAlert;
  return (
    <div className="flex flex-wrap items-center gap-3 p-3 text-sm">
      <Icon size={16} className={`shrink-0 ${ok ? 'text-status-done' : 'text-status-waiting'}`} />
      <div className="min-w-0 flex-1 basis-48">
        {title}
        {children && <div className="text-xs break-words text-muted">{children}</div>}
      </div>
      {action}
    </div>
  );
}

export function ChromeMissing({ runner, install }: { runner: string; install: string }) {
  return (
    <StatusRow ok={false} title={`Chrome was not found on ${runner}`}>
      Runs there have no browser until you run <code>{install}</code> on that machine.
    </StatusRow>
  );
}

/** Before a launch: names what keeps the agent from its browser, or shows nothing. */
export function BrowserProblems({ agent }: { agent: Partial<AgentInput> }) {
  return agent.browser?.mode === 'own' ? <Problems claude={agent.runtime === 'claude'} /> : null;
}

function Problems({ claude }: { claude: boolean }) {
  const { missing, plugin } = useBrowserStatus();
  const noPlugin = claude && !plugin?.enabled;
  if (!missing.length && !noPlugin) return null;
  return (
    <div role="note" className="mb-3 rounded-control border border-line">
      {noPlugin && (
        <StatusRow
          ok={false}
          title={`The Playwright plugin is ${plugin ? 'turned off' : 'not installed'}`}
        >
          The run goes ahead without a browser. See Browser in the agent&apos;s settings.
        </StatusRow>
      )}
      {missing.map((r) => (
        <ChromeMissing key={r.name} runner={r.name} install={r.install} />
      ))}
    </div>
  );
}
