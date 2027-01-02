'use client';
import { ShieldCheck } from 'lucide-react';
import { PanelHeading, ProviderIcon, StatusBadge } from '../shell/common';
import { relative, runnerOnline } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { PlanUsage } from './plan-usage';

type Row = Record<string, any>;

/** The runtimes the host runner last reported, and the project roots it accepts. */
export function ProvidersPanel() {
  const { snapshot, now } = useWorkspace();
  const runner = snapshot.settings.runner;
  const online = runnerOnline(runner, now);
  const claude = runner?.providers?.claude;
  const codex = runner?.providers?.codex;
  const opencode = runner?.providers?.opencode;
  const cli = (info: Row | undefined) =>
    info?.version ? `${info.version} · tested ${info.testedVersion}` : 'Not found on the host';
  const rows = [
    { icon: 'claude', name: 'Claude Code CLI', detail: cli(claude), ready: claude?.ready },
    {
      icon: 'claude',
      name: 'Claude Agent SDK',
      detail: claude?.sdkVersion ? `${claude.sdkVersion} · pinned` : 'Waiting for host runner',
      ready: !!claude?.sdkVersion,
    },
    { icon: 'codex', name: 'Codex CLI', detail: cli(codex), ready: codex?.ready },
    {
      icon: 'acp',
      name: 'OpenCode (ACP agents)',
      // #114: optional; only ACP agents need it.
      detail: opencode?.version
        ? opencode.version
        : 'Optional, not found on the host. Crewfloor offers to install it when an agent needs it',
      ready: opencode?.ready,
    },
  ];
  return (
    <section className="panel">
      <PanelHeading title="Runtimes" />
      <p className="subtle px-3">
        Runner {online ? 'online' : 'offline'}
        {runner?.lastSeen ? ` · last seen ${relative(runner.lastSeen)}` : ' · never seen'}
      </p>
      <div className="provider-settings">
        {rows.map(({ icon, name, detail, ready }) => (
          <div className="provider-setting" key={name}>
            <ProviderIcon name={icon} />
            <div>
              <h3>{name}</h3>
              <p>{runner ? detail : 'Waiting for host runner'}</p>
            </div>
            <StatusBadge status={online && ready ? 'ready' : 'offline'} />
          </div>
        ))}
      </div>
      <PlanUsage />
      <div className="policy-list">
        <h3 className="text-sm font-medium">Project roots</h3>
        {runner?.projectRoots?.length ? (
          runner.projectRoots.map((root: string) => <code key={root}>{root}</code>)
        ) : (
          <p className="subtle">Reported by the runner (PROJECT_ROOTS in the host .env).</p>
        )}
      </div>
      <div className="panel-footer">
        <ShieldCheck size={14} /> Provider credentials are read on the host, never stored in the
        browser.
      </div>
    </section>
  );
}
