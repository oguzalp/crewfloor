'use client';
import { useCallback, useEffect, useState } from 'react';
import type { AuthSession } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Skeleton } from '../ui/skeleton';
import { PanelHeading } from '../shell/common';
import { relative } from '../shell/lib/format';
import { Field } from '../shell/login';
import { useWorkspace } from '../shell/workspace';
import { useAuthUser } from './use-auth-user';

/** The local account (#135): change the password and end signed-in sessions. */
export function AccountPanel() {
  const { request, act, setError } = useWorkspace();
  const [sessions, setSessions] = useState<AuthSession[] | null>(null);
  const me = useAuthUser();
  const load = useCallback(
    () => request('/auth/sessions').then(setSessions, (e: Error) => setError(e.message)),
    [request, setError],
  );
  useEffect(() => void load(), [load]);
  const changePassword = (form: HTMLFormElement) => {
    const values = new FormData(form);
    if (values.get('newPassword') !== values.get('repeat'))
      return setError('The new passwords do not match');
    void act(async () => {
      await request('/auth/password', {
        currentPassword: values.get('currentPassword'),
        newPassword: values.get('newPassword'),
      });
      form.reset();
      await load();
    }, 'Password changed; other sessions were signed out');
  };
  const revoke = (path: string, method?: string) =>
    act(async () => {
      await request(path, method ? undefined : {}, method);
      await load();
    }, 'Signed out');
  return (
    <>
      <section className="panel">
        <PanelHeading title="Account" />
        {me && (
          <p className="px-3 text-sm" data-testid="account-role">
            Signed in as <strong>{me.username}</strong>, role <strong>{me.role}</strong>.
          </p>
        )}
        <form
          className="flex max-w-sm flex-col gap-3 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            changePassword(e.currentTarget);
          }}
        >
          <Field
            label="Current password"
            name="currentPassword"
            type="password"
            autoComplete="current-password"
          />
          <Field
            label="New password"
            name="newPassword"
            type="password"
            autoComplete="new-password"
            minLength={12}
            hint="At least 12 characters."
          />
          <Field
            label="Repeat new password"
            name="repeat"
            type="password"
            autoComplete="new-password"
          />
          <Button type="submit" className="self-start">
            Change password
          </Button>
        </form>
      </section>
      <section className="panel">
        <PanelHeading
          title="Signed-in sessions"
          count={sessions?.length}
          right={
            <button
              className="text-button"
              onClick={() => void revoke('/auth/sessions/revoke-others')}
            >
              Sign out other sessions
            </button>
          }
        />
        {!sessions && <Skeleton label="Loading sessions" className="mx-3 mb-3 h-8" />}
        {!!sessions?.length && (
          <div className="table-scroll">
            <table className="run-table">
              <thead>
                <tr>
                  <th>Browser</th>
                  <th>Signed in</th>
                  <th>Last seen</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => (
                  <tr key={s.id} data-testid="auth-session-row">
                    <td>{s.userAgent || 'Unknown'}</td>
                    <td className="nowrap">{relative(s.createdAt)}</td>
                    <td className="nowrap">{relative(s.lastSeenAt)}</td>
                    <td>
                      {s.current ? (
                        <span className="badge ready">
                          <span />
                          This browser
                        </span>
                      ) : (
                        <button
                          className="text-button"
                          onClick={() => void revoke(`/auth/sessions/${s.id}`, 'DELETE')}
                        >
                          Revoke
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
    </>
  );
}
