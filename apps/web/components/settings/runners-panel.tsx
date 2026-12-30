'use client';
import { useState } from 'react';
import { Plus } from 'lucide-react';
import type { CreatedRunner, Runner } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { Skeleton } from '../ui/skeleton';
import { Field, PanelHeading } from '../shell/common';
import { FormDialog } from '../shell/form-dialog';
import { relative } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { CopyButton } from '../ui/copy-button';
import { canDeleteRunner, deletePrompt, revokedNotice, revokePrompt, runnerSetup } from './runners';
import { useRunners } from './use-runners';

const status = (r: Runner) => (r.revokedAt ? 'revoked' : r.online ? 'online' : 'offline');

/** Machines that run agents (#67). Writes are admin-only; the API refuses the rest. */
export function RunnersPanel() {
  const { request, act } = useWorkspace();
  const { runners, error, load } = useRunners();
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState<CreatedRunner | null>(null);
  const makeDefault = (r: Runner) =>
    void act(async () => {
      await request(`/runners/${r.id}/default`, undefined, 'POST');
      await load();
    }, `${r.name} is the default runner`);
  const revoke = (r: Runner) => {
    if (confirm(revokePrompt(r)))
      void act(async () => {
        const result = await request(`/runners/${r.id}/revoke`, undefined, 'POST');
        await load();
        return result;
      }, revokedNotice);
  };
  const remove = (r: Runner) => {
    if (confirm(deletePrompt(r)))
      void act(async () => {
        await request(`/runners/${r.id}`, undefined, 'DELETE');
        await load();
      }, `${r.name} deleted`);
  };
  return (
    <section className="panel">
      <PanelHeading
        title="Runners"
        count={runners?.length}
        right={
          <button className="text-button teal" onClick={() => setAdding(true)}>
            <Plus size={14} /> Add runner
          </button>
        }
      />
      {error && <p className="error-text px-3">{error}</p>}
      {!runners && !error && <Skeleton label="Loading runners" className="mx-3 mb-3 h-8" />}
      {!!runners?.length && (
        <div className="table-scroll">
          <table className="run-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Status</th>
                <th>Last seen</th>
                <th>Projects</th>
                <th>Providers</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {runners.map((r) => (
                <tr key={r.id} data-testid="runner-row">
                  <td className="nowrap">
                    {r.name} {r.isDefault && <span className="badge">Default</span>}
                    {r.prefix && <code className="block text-xs text-faint">{r.prefix}…</code>}
                  </td>
                  <td>
                    <span className={`badge ${status(r) === 'online' ? 'ready' : ''}`}>
                      <span />
                      {status(r)}
                    </span>
                  </td>
                  <td className="nowrap">{r.lastSeenAt ? relative(r.lastSeenAt) : 'Never'}</td>
                  <td>{r.projectCount}</td>
                  <td className="font-mono">{Object.keys(r.providers).join(', ') || '—'}</td>
                  <td className="nowrap text-right">
                    <div className="flex justify-end gap-3">
                      {!r.isDefault && !r.revokedAt && (
                        <>
                          <button className="text-button" onClick={() => makeDefault(r)}>
                            Make default
                          </button>
                          <button className="text-button" onClick={() => revoke(r)}>
                            Revoke
                          </button>
                        </>
                      )}
                      {canDeleteRunner(r) && (
                        <button
                          className="text-button"
                          aria-label={`Delete ${r.name}`}
                          onClick={() => remove(r)}
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="panel-footer">
        The default runner also runs host-level work: tracker sync, connection tests, backups and
        pasted keys.
      </div>
      <FormDialog
        open={adding}
        onClose={() => setAdding(false)}
        title="Add runner"
        submitLabel="Add runner"
        message="Runner added"
        onSubmit={async (form) => {
          setCreated(await request('/runners', { name: String(form.get('name') ?? '').trim() }));
          await load();
        }}
      >
        <Field label="Name" hint="The machine it runs on, for example: Build server.">
          <input name="name" required maxLength={80} autoComplete="off" />
        </Field>
      </FormDialog>
      <RunnerTokenDialog created={created} onClose={() => setCreated(null)} />
    </section>
  );
}

/** Shows the raw token once. It lives only in this dialog's props, never in storage or a URL. */
function RunnerTokenDialog({
  created,
  onClose,
}: {
  created: CreatedRunner | null;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={!!created}
      onOpenChange={(v) => !v && onClose()}
      title={`Runner "${created?.runner.name ?? ''}" added`}
      description="Copy the token now. Crewfloor stores only a hash and cannot show it again."
    >
      {created && (
        <div className="dialog-form">
          <Field label="Token">
            <input readOnly value={created.token} className="font-mono" spellCheck={false} />
          </Field>
          <CopyButton text={created.token} label="Copy token" />
          <p className="subtle">
            On the runner&apos;s machine, from a Crewfloor checkout, set your API address (https
            unless it is this machine) and project folders, then run:
          </p>
          <pre className="rounded border border-line bg-panel-2 p-2 whitespace-pre-wrap break-all">
            {runnerSetup(created.token)}
          </pre>
          <CopyButton text={runnerSetup(created.token)} label="Copy setup command" />
          <div className="dialog-actions">
            <Button type="button" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
