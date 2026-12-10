'use client';
import { Button } from '../ui/button';
import { PanelHeading, Policy } from '../shell/common';
import { runnerOnline } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';

// Ported from the classic Settings panels: storage, runner errors, lock.
export function StoragePanel() {
  const { snapshot, now, act, request } = useWorkspace();
  const runner = snapshot.settings.runner;
  return (
    <>
      <section className="panel">
        <PanelHeading title="Storage & diagnostics" />
        <div className="policy-list">
          <Policy name="Host runner" value={runnerOnline(runner, now) ? 'Connected' : 'Offline'} />
          <p className="subtle">
            Host journals and worktrees live in <code>.local/runner</code>.
          </p>
          {runner?.errors?.map((x: string, i: number) => (
            <p className="error-text" key={i}>
              {x}
            </p>
          ))}
        </div>
      </section>
      <section className="panel">
        <PanelHeading title="This workspace" />
        <div className="policy-list">
          <p className="subtle">
            A single-user local application. GitHub Issues track development; this application’s
            task board lives in PostgreSQL.
          </p>
          {/* act() refreshes after logout; the 401 from /state shows the sign-in screen. */}
          <Button variant="outline" onClick={() => void act(() => request('/auth/logout', {}))}>
            Lock workspace
          </Button>
        </div>
      </section>
    </>
  );
}
