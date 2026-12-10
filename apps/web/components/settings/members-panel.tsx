'use client';
import { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { roles, type CreatedInvite, type Invite, type Member } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { SelectField } from '../ui/select-field';
import { Skeleton } from '../ui/skeleton';
import { Field, PanelHeading } from '../shell/common';
import { FormDialog } from '../shell/form-dialog';
import { relative } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { CopyButton } from './api-token-dialog';
import { useAuthUser } from './use-auth-user';

const inviteRoles = roles.filter((r) => r !== 'owner');

/** Members, their roles and invite links (#66); the owner's alone. */
export function MembersPanel() {
  const { request, act, setError } = useWorkspace();
  const me = useAuthUser();
  const [members, setMembers] = useState<Member[] | null>(null);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [inviting, setInviting] = useState(false);
  const [created, setCreated] = useState<CreatedInvite | null>(null);
  const load = useCallback(
    () =>
      Promise.all([request('/members'), request('/invites')]).then(
        ([m, i]: [Member[], Invite[]]) => {
          setMembers(m);
          setInvites(i);
        },
        (e: Error) => setError(e.message),
      ),
    [request, setError],
  );
  useEffect(() => void load(), [load]);
  const change = (path: string, body: object | undefined, method: string, message: string) =>
    act(async () => {
      await request(path, body, method);
      await load();
    }, message);
  const remove = (m: Member) => {
    if (confirm(`Remove ${m.username}? Their account, sessions and API tokens are deleted.`))
      void change(`/members/${m.id}`, undefined, 'DELETE', 'Member removed');
  };
  return (
    <>
      <section className="panel">
        <PanelHeading
          title="Members"
          count={members?.length}
          right={
            <button className="text-button teal" onClick={() => setInviting(true)}>
              <Plus size={14} /> Invite member
            </button>
          }
        />
        {!members && <Skeleton label="Loading members" className="mx-3 mb-3 h-8" />}
        {!!members?.length && (
          <div className="table-scroll">
            <table className="run-table">
              <thead>
                <tr>
                  <th>Username</th>
                  <th>Role</th>
                  <th>Joined</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.id} data-testid="member-row">
                    <td>
                      {m.username}
                      {m.id === me?.id && <span className="subtle"> (you)</span>}
                    </td>
                    <td>
                      <SelectField
                        aria-label={`Role of ${m.username}`}
                        value={m.role}
                        onChange={(e) =>
                          void change(
                            `/members/${m.id}`,
                            { role: e.target.value },
                            'PATCH',
                            'Role changed',
                          )
                        }
                      >
                        {roles.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </SelectField>
                    </td>
                    <td className="nowrap">{relative(m.createdAt)}</td>
                    <td>
                      {m.id !== me?.id && (
                        <button className="text-button" onClick={() => remove(m)}>
                          Remove
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="panel">
        <PanelHeading title="Open invites" count={invites.length} />
        {!!invites.length && (
          <div className="table-scroll">
            <table className="run-table">
              <thead>
                <tr>
                  <th>Role</th>
                  <th>Created</th>
                  <th>Expires</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {invites.map((i) => (
                  <tr key={i.id} data-testid="invite-row">
                    <td>{i.role}</td>
                    <td className="nowrap">{relative(i.createdAt)}</td>
                    <td className="nowrap">{new Date(i.expiresAt).toLocaleDateString()}</td>
                    <td>
                      <button
                        className="text-button"
                        onClick={() =>
                          void change(`/invites/${i.id}`, undefined, 'DELETE', 'Invite revoked')
                        }
                      >
                        Revoke
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="panel-footer">
          An invite link works once and expires after 7 days. Send it yourself; Crewfloor sends no
          email.
        </div>
      </section>
      <FormDialog
        open={inviting}
        onClose={() => setInviting(false)}
        title="Invite member"
        submitLabel="Create link"
        message="Invite link created"
        onSubmit={async (form) => {
          setCreated(await request('/invites', { role: form.get('role') }));
          await load();
        }}
      >
        <Field label="Role">
          <SelectField name="role" defaultValue="member" aria-label="Role">
            {inviteRoles.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </SelectField>
        </Field>
      </FormDialog>
      <Dialog
        open={!!created}
        onOpenChange={(v) => !v && setCreated(null)}
        title={`Invite link for a new ${created?.role ?? ''}`}
        description="Copy it now. Crewfloor stores only a hash and cannot show it again."
      >
        {created && (
          <div className="dialog-form">
            <Field label="Invite link">
              <input readOnly value={created.link} className="font-mono" spellCheck={false} />
            </Field>
            <CopyButton text={created.link} label="Copy invite link" />
            <div className="dialog-actions">
              <Button type="button" onClick={() => setCreated(null)}>
                Done
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </>
  );
}
