'use client';
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowRight, Loader2, ShieldCheck } from 'lucide-react';
import type { AuthStatus } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Logo, LogoMark } from './logo';
import { SetupForm } from './setup-form';
import { useWorkspace } from './workspace';

export function Boot({ error }: { error: string }) {
  return (
    <main className="flex h-screen flex-col items-center justify-center gap-3 bg-bg text-text">
      <LogoMark size={36} />
      <Loader2 className="animate-spin" size={20} />
      <p className="text-sm text-muted">Connecting to your workspace…</p>
      {error && <p className="text-sm text-status-stopped">{error}</p>}
    </main>
  );
}

/** Setup on a workspace without an account (#135), otherwise sign-in. */
export function Login() {
  const { request, refresh, error } = useWorkspace();
  const [setupRequired, setSetupRequired] = useState<boolean | null>(null);
  useEffect(() => {
    request('/auth/status').then(
      (status: AuthStatus) => {
        // Already signed in (a public demo signs visitors in as its guest): open the workspace.
        if (status.user) void refresh();
        else setSetupRequired(status.setupRequired);
      },
      () => setSetupRequired(false),
    );
  }, [request, refresh]);
  if (setupRequired === null) return <Boot error={error} />;
  return setupRequired ? <SetupForm /> : <SignInForm />;
}

function SignInForm() {
  const { act, request } = useWorkspace();
  return (
    <AuthCard
      title="Good work starts with a clear view."
      subtitle="Your local office for AI agents, tasks and schedules."
      submit="Open workspace"
      onSubmit={(values) =>
        act(() =>
          request('/auth/login', {
            username: values.get('username'),
            password: values.get('password'),
          }),
        )
      }
    >
      <Field label="Username" name="username" autoComplete="username" />
      <Field label="Password" name="password" type="password" autoComplete="current-password" />
    </AuthCard>
  );
}

export function Field({
  label,
  hint,
  ...input
}: { label: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const hintId = useId();
  // The hint sits outside the label, so the field's accessible name is the label alone.
  return (
    <div className="flex flex-col gap-1 text-sm">
      <label className="flex flex-col gap-1">
        <span>{label}</span>
        <input
          className="rounded-control border border-line bg-bg-2 px-3 py-2"
          required
          aria-describedby={hint ? hintId : undefined}
          {...input}
        />
      </label>
      {hint && (
        <small id={hintId} className="text-faint">
          {hint}
        </small>
      )}
    </div>
  );
}

export function AuthCard({
  title,
  subtitle,
  submit,
  onSubmit,
  children,
}: {
  title: string;
  subtitle: string;
  submit: string;
  onSubmit: (values: FormData) => Promise<void> | void;
  children: ReactNode;
}) {
  const { error, loading } = useWorkspace();
  const send = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void onSubmit(new FormData(e.currentTarget));
  };
  return (
    <main className="flex h-screen items-center justify-center bg-bg text-text">
      <form
        className="flex w-full max-w-sm flex-col gap-4 rounded-card border border-line bg-panel p-8"
        onSubmit={send}
      >
        <Logo size={32} />
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="-mt-2 text-sm text-muted">{subtitle}</p>
        {children}
        <Button disabled={loading} type="submit">
          {loading ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <>
              {submit} <ArrowRight size={16} />
            </>
          )}
        </Button>
        {error && (
          <p className="text-sm text-status-stopped" role="alert">
            {error}
          </p>
        )}
        <small className="flex items-center gap-1 text-faint">
          <ShieldCheck size={14} /> Local application · Credentials stay on this computer
        </small>
      </form>
    </main>
  );
}
