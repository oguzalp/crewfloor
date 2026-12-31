'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, Loader2 } from 'lucide-react';
import type { Runner, RunnerSetupCode } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { CopyButton } from '../ui/copy-button';
import { Dialog } from '../ui/dialog';
import { Segmented } from '../ui/segmented';
import {
  installCommand,
  reachable,
  runnerSetup,
  setupStage,
  type SetupStage,
  type SetupTarget,
} from './runners';

/** `token` is there only right after a runner was added, for setting it up by hand. */
export type RunnerSetup = { runner: Runner; code: RunnerSetupCode; token?: string };

const steps = {
  linux: [
    'Creates a user "crewfloor", so agents cannot reach your own files',
    'Installs the runner in the version of this Crewfloor',
    'Starts it now and after every restart',
  ],
  own: [
    'Runs the runner as you, with the programs and sign-ins you already have',
    'Installs the runner in the version of this Crewfloor',
    'Starts it now and after every restart',
  ],
  mac: [
    'Installs the runner under your own user, in the version of this Crewfloor',
    'Starts it now and every time you sign in',
  ],
};

/** The one command that makes a machine this runner (#269); waits until the runner is online. */
export function RunnerSetupDialog({
  setup,
  runners,
  load,
  onClose,
}: {
  setup: RunnerSetup;
  runners: Runner[];
  load: () => Promise<void>;
  onClose: () => void;
}) {
  const [target, setTarget] = useState<SetupTarget>('linux');
  const [ownUser, setOwnUser] = useState(false);
  const runner = runners.find((r) => r.id === setup.runner.id);
  // The heartbeat known when the code was used; a later one comes from the new install.
  const [seenAtUse, setSeenAtUse] = useState<string | null>();
  // Only once the list shows the code can a missing one mean that it expired.
  const [listed, setListed] = useState(false);
  const used = !!runner && runner.prefix !== setup.runner.prefix;
  if (runner?.setupPending && !listed) setListed(true);
  if (used && seenAtUse === undefined) setSeenAtUse(runner.lastSeenAt);
  const stage = setupStage(runner, { used, listed, seenAtUse });

  useEffect(() => {
    if (stage === 'online') return;
    void load();
    const timer = setInterval(() => void load(), 2000);
    return () => clearInterval(timer);
  }, [stage, load]);
  const { name } = setup.runner;
  const origin = window.location.origin;
  const command = installCommand(origin, setup.code.code, target, ownUser);
  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={`Set up ${name}`}
      description={
        setup.token
          ? 'Run this command on the machine that should run your agents.'
          : 'Run this command on its machine. Projects and settings stay; the old token works until the command has run.'
      }
    >
      <div className="dialog-form">
        {reachable(origin) ? (
          <>
            <div>
              <Segmented
                label="System"
                value={target}
                onChange={setTarget}
                options={[
                  { value: 'linux', label: 'Linux' },
                  { value: 'mac', label: 'macOS' },
                ]}
              />
            </div>
            <pre
              data-testid="setup-command"
              className="m-0 rounded border border-line bg-panel-2 p-3 whitespace-pre-wrap break-all"
            >
              {command}
            </pre>
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-faint">Works once, for 15 minutes.</span>
              <CopyButton text={command} label="Copy command" />
            </div>
            <ul className="m-0 grid list-none gap-1.5 p-0 text-sm text-muted">
              {steps[target === 'linux' && ownUser ? 'own' : target].map((step) => (
                <li key={step} className="flex items-start gap-2">
                  <Check size={15} className="mt-0.5 shrink-0 text-teal" aria-hidden /> {step}
                </li>
              ))}
            </ul>
            {target === 'linux' && (
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={ownUser}
                  onChange={(e) => setOwnUser(e.target.checked)}
                />
                <span>
                  Use my own user
                  <span className="block text-xs text-faint">
                    Agents can then do everything you can on that machine, sudo and Docker included.
                  </span>
                </span>
              </label>
            )}
            <SetupState name={name} stage={stage} />
          </>
        ) : (
          <p className="m-0 text-sm text-muted">
            Other machines cannot reach this Crewfloor: its address is {origin}. Put it on a domain
            with HTTPS first, then add runners from there.
          </p>
        )}
        {setup.token && <ByHand token={setup.token} />}
        <div className="dialog-actions">
          {stage === 'online' && (
            <Button asChild>
              <Link href="/settings/projects">Connect a project</Link>
            </Button>
          )}
          <Button
            type="button"
            variant={stage === 'online' ? 'outline' : 'default'}
            onClick={onClose}
          >
            {stage === 'online' ? 'Done' : 'Close'}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

const messages: Record<SetupStage, (name: string) => string> = {
  waiting: (name: string) => `Waiting for ${name} to connect…`,
  installing: (name: string) => `Installing ${name}… The terminal there shows its progress.`,
  online: (name: string) => `${name} is online. You can connect a project to it now.`,
  expired: () => 'This command has expired. Close this and choose New setup command.',
};
function SetupState({ name, stage }: { name: string; stage: SetupStage }) {
  return (
    <div role="status" className="flex items-center gap-2 rounded border border-line p-3 text-sm">
      {stage === 'online' && <Check size={16} className="shrink-0 text-teal" aria-hidden />}
      {(stage === 'waiting' || stage === 'installing') && (
        <Loader2 size={16} className="spin shrink-0 text-faint" aria-hidden />
      )}
      {messages[stage](name)}
    </div>
  );
}

/** For a system the command does not support; needs a Crewfloor checkout. */
function ByHand({ token }: { token: string }) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted">Set up by hand with a token</summary>
      <div className="mt-2 grid gap-2">
        <p className="m-0 text-muted">
          From a Crewfloor checkout, set your address and project folders and run this. The token is
          shown only now, and stops working when the command above is used.
        </p>
        <pre className="m-0 rounded border border-line bg-panel-2 p-2 whitespace-pre-wrap break-all">
          {runnerSetup(token)}
        </pre>
        <div>
          <CopyButton text={runnerSetup(token)} label="Copy manual command" />
        </div>
      </div>
    </details>
  );
}
