'use client';
import { formatDateTime } from '../../lib/format-date';
import { useEffect, useRef, useState } from 'react';
import type { BackupEntry, MaintenanceResult } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Field, PanelHeading } from '../shell/common';
import { runnerOnline } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { SelectField } from '../ui/select-field';

const megabytes = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MB`;
const when = (iso: string) => formatDateTime(iso);

/**
 * Waits for the API to go down and come back, then reloads. If the runner refused the restore
 * the API never goes down; its maintenance result then ends the wait.
 */
function useRestartWatch(since: number | null, whileUp: () => Promise<void>) {
  // Renders must not restart the interval, or it would forget that the API went down.
  const latest = useRef(whileUp);
  useEffect(() => {
    latest.current = whileUp;
  });
  useEffect(() => {
    if (since === null) return;
    let wentDown = false;
    const timer = setInterval(async () => {
      const up = await fetch('/api/v1/health')
        .then((r) => r.ok)
        .catch(() => false);
      if (!up) wentDown = true;
      else if (wentDown) window.location.reload();
      else await latest.current();
    }, 2000);
    return () => clearInterval(timer);
  }, [since]);
}

/** Backups and restore through the host runner; files live in the repository's `backups/`. */
export function BackupPanel() {
  const { snapshot, now, act, request, refresh } = useWorkspace();
  const runner = snapshot.settings.runner;
  const online = runnerOnline(runner, now);
  const backups: BackupEntry[] = runner?.backups ?? [];
  const last: MaintenanceResult | undefined = runner?.maintenance;
  const [file, setFile] = useState('');
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');
  const [since, setSince] = useState<number | null>(null);
  const selected = file || backups[0]?.file || '';
  // A restore result newer than the click means the runner is done (it refused or failed).
  useRestartWatch(since, async () => {
    if (since !== null && last?.kind === 'restore' && new Date(last.at).getTime() >= since)
      setSince(null);
    else await refresh();
  });
  const submit = async () => {
    setError('');
    try {
      await request('/settings/restore', { file: selected, confirm: typed });
      setTyped('');
      setSince(Date.now());
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <section className="panel">
      <PanelHeading title="Backup & restore" count={backups.length} />
      <div className="policy-list">
        <p className="subtle" data-testid="last-backup">
          {backups[0]
            ? `Last backup: ${backups[0].file} · ${megabytes(backups[0].size)} · ${when(backups[0].modifiedAt)}`
            : 'No backups yet.'}
        </p>
        {last && !last.ok && (
          <p className="error-text">
            Last {last.kind} failed ({when(last.at)}): {last.error}
          </p>
        )}
        <Button
          variant="outline"
          size="sm"
          disabled={!online}
          onClick={() => void act(() => request('/settings/backup', {}), 'Backup queued')}
        >
          Back up now
        </Button>
        {!online && <p className="subtle">The host runner is offline.</p>}
        {!!backups.length && (
          <ul className="subtle" aria-label="Backup files">
            {backups.map((b) => (
              <li key={b.file} className="font-mono">
                {b.file} · {megabytes(b.size)}
              </li>
            ))}
          </ul>
        )}
        <p className="subtle">
          Files are in <code>backups/</code>; drop a <code>pnpm backup</code> file there to restore
          it. Host journals and worktrees in <code>.local/runner</code> are not included.
        </p>
        <div className="danger-card" role="group" aria-label="Restore">
          <strong>Restore replaces all application data</strong>
          <ul className="subtle">
            <li>The api, worker and web services restart.</li>
            <li>All schedules are paused.</li>
            <li>Unfinished runs are marked interrupted.</li>
          </ul>
          {since !== null ? (
            <p role="status">Restoring; Crewfloor restarts in about a minute.</p>
          ) : (
            <>
              <Field label="Backup file">
                <SelectField value={selected} onChange={(e) => setFile(e.target.value)}>
                  {backups.map((b) => (
                    <option key={b.file} value={b.file}>
                      {b.file}
                    </option>
                  ))}
                </SelectField>
              </Field>
              <Field label="Type RESTORE to confirm">
                <input value={typed} onChange={(e) => setTyped(e.target.value)} />
              </Field>
              {error && <p className="error-text">{error}</p>}
              <Button
                variant="destructive"
                size="sm"
                disabled={typed !== 'RESTORE' || !selected || !online}
                onClick={() => void submit()}
              >
                Restore…
              </Button>
              <p className="subtle">
                If the runner stops during a restore, only the database is left running; run{' '}
                <code>pnpm start:local</code>.
              </p>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
