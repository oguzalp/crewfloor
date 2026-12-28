'use client';
import { useState } from 'react';
import { Pause, Play, Square } from 'lucide-react';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { activeRunsIn, killSwitchMessage, readKillSwitch } from './lib/kill-switch';
import { useWorkspace } from './workspace';

/** Top-bar global switch: Pause queue or Stop all, then a "Queue paused" pill with Resume. */
export function StopAllButton() {
  const [open, setOpen] = useState(false);
  const { snapshot, request, act, loading } = useWorkspace();
  const paused = readKillSwitch(snapshot.settings).all;
  const activeRuns = activeRunsIn(snapshot, 'all').length;

  const send = async (action: 'pause' | 'stop' | 'resume') => {
    await act(
      () => request('/kill-switch', { scope: 'all', action }),
      (result) => killSwitchMessage(action, 'all', result),
    );
    setOpen(false);
  };

  if (paused)
    return (
      <>
        <Badge variant="paused" className="shrink-0">
          Queue paused
        </Badge>
        <Button variant="outline" size="sm" disabled={loading} onClick={() => void send('resume')}>
          <Play size={14} /> Resume
        </Button>
      </>
    );

  return (
    <>
      <Button variant="outline" size="sm" aria-label="Stop all" onClick={() => setOpen(true)}>
        <Square size={14} /> <span className="max-[479px]:hidden">Stop all</span>
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Stop all?"
        description="Pause holds the queue; Stop also cancels what is running."
      >
        <div className="dialog-body">
          <p className="text-sm text-muted">
            Cancels {activeRuns} active run{activeRuns === 1 ? '' : 's'}. New runs and schedules
            wait until you resume.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={loading}>
              Cancel
            </Button>
            <Button variant="outline" onClick={() => void send('pause')} disabled={loading}>
              <Pause size={14} /> Pause queue
            </Button>
            <Button variant="destructive" onClick={() => void send('stop')} disabled={loading}>
              Stop all
            </Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}
