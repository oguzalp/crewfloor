'use client';
import { useState } from 'react';
import { heldBy } from '@crewfloor/shared';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { activeRunsIn, killSwitchMessage, readKillSwitch } from '../shell/lib/kill-switch';
import { useWorkspace } from '../shell/workspace';

/** Pause, Stop and Resume for one agent or department; #43's agent panel mounts it too. */
export function KillSwitchControls({
  scope,
  id,
  name,
}: {
  scope: 'agent' | 'department';
  id: string;
  name: string;
}) {
  const { snapshot, request, act, loading } = useWorkspace();
  const [confirming, setConfirming] = useState(false);
  const state = readKillSwitch(snapshot.settings);
  const own = (scope === 'agent' ? state.agents : state.departments).includes(id);
  const departmentId =
    scope === 'department' ? id : snapshot.agents.find((a) => a.id === id)?.departmentId;
  const holder = heldBy(state, { departmentId });
  const activeRuns = activeRunsIn(snapshot, scope, id).length;

  const send = async (action: 'pause' | 'stop' | 'resume') => {
    await act(
      () => request('/kill-switch', { scope, id, action }),
      (result) => killSwitchMessage(action, name, result),
    );
    setConfirming(false);
  };

  if (!own && holder)
    return (
      <span className="flex items-center gap-2">
        <Badge variant="paused">{holder === 'all' ? 'Queue paused' : 'Paused by department'}</Badge>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled
          title={`Resume the ${holder === 'all' ? 'queue in the top bar' : 'department'} first`}
        >
          Resume
        </Button>
      </span>
    );

  if (own)
    return (
      <span className="flex items-center gap-2">
        <Badge variant="paused">Paused</Badge>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={`Resume ${name}`}
          disabled={loading}
          onClick={() => void send('resume')}
        >
          Resume
        </Button>
      </span>
    );

  return (
    <span className="flex items-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={`Pause ${name}`}
        disabled={loading}
        onClick={() => void send('pause')}
      >
        Pause
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={`Stop ${name}`}
        disabled={loading}
        onClick={() => setConfirming(true)}
      >
        Stop
      </Button>
      <Dialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Stop ${name}?`}
        description="Queued runs and schedules wait until you resume."
      >
        <div className="dialog-body">
          <p className="text-sm text-muted">
            Stops {activeRuns} active run{activeRuns === 1 ? '' : 's'} of {name} and holds its
            queue.
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={loading}
              onClick={() => void send('stop')}
            >
              Stop
            </Button>
          </div>
        </div>
      </Dialog>
    </span>
  );
}
