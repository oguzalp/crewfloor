'use client';
import { useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, ShieldCheck } from 'lucide-react';
import {
  commandRuleRuntimes,
  requestCommand,
  classifyRequest,
  commandShortcut,
  rememberable,
  requestPreview,
} from '@crewfloor/shared';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { categoryNames, permissionLabels, short } from './lib/format';
import { RequestPreviewView } from './request-preview-view';
import { TaskLink } from '../tasks/task-link';
import { useWorkspace } from './workspace';

export type Card = {
  approval: Record<string, any>;
  decide: (id: string, decision: 'allow' | 'deny') => void;
  disabled: boolean;
};

export function RunLine({ runId }: { runId: string }) {
  const { snapshot } = useWorkspace();
  const taskId = snapshot.runs.find((r) => r.id === runId)?.taskId;
  const task = snapshot.tasks.find((t) => t.id === taskId);
  return (
    <div className="flex items-center justify-between py-1">
      <small className="text-xs text-faint">
        {task && (
          <>
            <TaskLink task={task} /> ·{' '}
          </>
        )}
        Run {short(runId)}
      </small>
      <Link href={`/runs/${runId}`} className="flex items-center gap-1 text-xs text-accent">
        Open run <ArrowUpRight size={12} />
      </Link>
    </div>
  );
}

/** Runs outside the snapshot's last 200 have no row here, hence "Unknown agent". */
export function useRunAgent(runId: string) {
  const { snapshot } = useWorkspace();
  const run = snapshot.runs.find((r) => r.id === runId);
  if (!run) return { name: 'Unknown agent', agent: undefined };
  if (!run.agentId) return { name: 'No agent', agent: undefined };
  const agent = snapshot.agents.find((a) => a.id === run.agentId);
  return { name: agent?.name ?? 'Unknown agent', agent };
}

export function PermissionCard({ approval: a, decide, disabled }: Card) {
  const { act, request } = useWorkspace();
  const [confirming, setConfirming] = useState(false);
  const { name, agent } = useRunAgent(a.runId);
  const categories = classifyRequest(a.request);
  const remember = rememberable(categories);
  // Offered only when it would change something; the API derives the categories again.
  const canRemember = !!remember && remember.some((c) => agent?.permissions?.[c] === 'ask');
  const names = categoryNames(remember ?? []);
  // #26/#120: an agent with a shell can allow this command's first word for good.
  const command = requestCommand(a.request) || null;
  const rule = command ? commandShortcut(command) : null;
  const canRule =
    !!rule &&
    !!agent &&
    commandRuleRuntimes.includes(agent.runtime) &&
    agent.permissions?.bash !== 'deny' &&
    !agent.commandRules?.allow?.includes(rule) &&
    !agent.commandRules?.deny?.includes(rule);
  const allowRule = () =>
    void act(
      () => request(`/approvals/${a.id}`, { decision: 'allow', alwaysCommand: true }),
      `${name} will run ${rule} without asking`,
    );

  const always = () => {
    setConfirming(false);
    void act(() => request(`/approvals/${a.id}`, { decision: 'allow', always: true }));
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
        <ShieldCheck size={16} />
        <span>{name}</span>
        {categories.map((c) => (
          <Badge key={c} variant={c === 'external' ? 'waiting' : 'default'}>
            {permissionLabels[c]}
          </Badge>
        ))}
      </div>
      <div className="pt-1 text-sm">
        {a.request.title || a.request.toolName || a.request.method || 'Provider permission'}
      </div>
      <RequestPreviewView preview={requestPreview(a.request)} />
      <RunLine runId={a.runId} />
      <details className="my-2">
        <summary className="cursor-pointer text-xs text-muted">Request details</summary>
        <pre className="overflow-x-auto text-xs">{JSON.stringify(a.request, null, 2)}</pre>
      </details>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {canRemember && (
          <Button
            variant="ghost"
            size="sm"
            className="mr-auto"
            disabled={disabled}
            data-shortcut="shift+a"
            onClick={() => setConfirming(true)}
          >
            Always allow {names} for {name}
          </Button>
        )}
        {canRule && (
          <Button
            variant="ghost"
            size="sm"
            className={canRemember ? undefined : 'mr-auto'}
            disabled={disabled}
            onClick={allowRule}
          >
            Always allow <code>{rule!.replace(/:\*$/, ' …')}</code>
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          data-shortcut="r"
          onClick={() => decide(a.id, 'deny')}
        >
          Reject
        </Button>
        <Button
          size="sm"
          disabled={disabled}
          data-shortcut="a"
          onClick={() => decide(a.id, 'allow')}
        >
          Approve
        </Button>
      </div>
      <Dialog open={confirming} onOpenChange={setConfirming} title={`Always allow ${names}?`}>
        <p className="text-sm text-muted">
          {name} will {names.toLowerCase()} without asking in future runs. This request is approved
          now. Runs already queued keep their current rules. You can change this in the agent&apos;s
          editor.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
          <Button onClick={always} disabled={disabled}>
            Always allow
          </Button>
        </div>
      </Dialog>
    </>
  );
}
