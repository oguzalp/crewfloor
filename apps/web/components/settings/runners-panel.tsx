'use client';
import { useState } from 'react';
import { Plus } from 'lucide-react';
import type { CreatedRunner, Runner, RunnerSetupCode } from '@crewfloor/shared';
import { Skeleton } from '../ui/skeleton';
import { Field, PanelHeading } from '../shell/common';
import { SelectField } from '../ui/select-field';
import { FormDialog } from '../shell/form-dialog';
import { relative } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { RunnerMenu, type RunnerAction } from './runner-menu';
import { RunnerSetupDialog, type RunnerSetup } from './runner-setup';
import { deletePrompt, revokedNotice, revokePrompt, signInLabel } from './runners';
import { useRunners } from './use-runners';

const status = (r: Runner) => (r.revokedAt ? 'revoked' : r.online ? 'online' : 'offline');

/** Machines that run agents (#67). Writes are admin-only; the API refuses the rest. */
export function RunnersPanel() {
  const { request, act } = useWorkspace();
  const { runners, error, load } = useRunners();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Runner | null>(null);
  const [setup, setSetup] = useState<RunnerSetup | null>(null);
  const hosted = !!runners?.some((r) => r.signIn);
  const setupCode = (r: Runner): Promise<RunnerSetupCode> =>
    request(`/runners/${r.id}/setup-code`, undefined, 'POST');
  const setUp = (r: Runner) =>
    void act(async () => setSetup({ runner: r, code: await setupCode(r) }), '');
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
  const pick = (r: Runner, action: RunnerAction) =>
    ({ edit: setEditing, setup: setUp, default: makeDefault, revoke, delete: remove })[action](r);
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
                {hosted && <th>CLI sign-ins</th>}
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
                  <td className="font-mono">
                    {Object.keys(r.providers)
                      .filter((x) => x !== 'browser')
                      .join(', ') || '—'}
                  </td>
                  {hosted && <td className="nowrap">{signInLabel(r)}</td>}
                  <td className="nowrap text-right">
                    <div className="flex items-center justify-end gap-3">
                      {r.canSetUp && !r.online && (
                        <button className="text-button teal" onClick={() => setUp(r)}>
                          {r.lastSeenAt ? 'Set up again' : 'Set up'}
                        </button>
                      )}
                      <RunnerMenu runner={r} onPick={(action) => pick(r, action)} />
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
          const { runner, token }: CreatedRunner = await request('/runners', {
            name: String(form.get('name') ?? '').trim(),
          });
          await load();
          setSetup({ runner, token, code: await setupCode(runner) });
        }}
      >
        <Field label="Name" hint="The machine it runs on, for example: Build server.">
          <input name="name" required maxLength={80} autoComplete="off" />
        </Field>
      </FormDialog>
      <FormDialog
        open={!!editing}
        onClose={() => setEditing(null)}
        title={`Edit ${editing?.name ?? ''}`}
        description="The name shows wherever a project's runner is named."
        onSubmit={async (form) => {
          const name = String(form.get('name') ?? '').trim();
          const signIn = form.get('signIn');
          const change = signIn === 'mine' || signIn === 'off' ? { name, signIn } : { name };
          await request(`/runners/${editing!.id}`, change, 'PATCH');
          await load();
        }}
      >
        <Field label="Name">
          <input
            name="name"
            required
            maxLength={80}
            autoComplete="off"
            defaultValue={editing?.name}
          />
        </Field>
        {editing?.signIn && (
          <Field
            label="Claude Code and Codex sign-ins on this machine"
            hint="Your own plan pays, for your runs only: nobody else can start runs with it. Sign in once on the machine, as the runner's user, with claude or codex login."
          >
            <SelectField name="signIn" defaultValue={editing.signIn}>
              <option value="off">Not used: agents need an API key</option>
              {editing.signIn === 'other' ? (
                <option value="other">In use by {signInLabel(editing)}, for their runs</option>
              ) : (
                <option value="mine">Mine: for runs that I start</option>
              )}
            </SelectField>
          </Field>
        )}
      </FormDialog>
      {setup && (
        <RunnerSetupDialog
          key={setup.code.code}
          setup={setup}
          runners={runners ?? []}
          load={load}
          onClose={() => setSetup(null)}
        />
      )}
    </section>
  );
}
