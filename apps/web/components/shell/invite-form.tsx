'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AuthCard, Boot, Field } from './login';
import { useWorkspace } from './workspace';

/** Accepting an invite link (#66): pick a username and password, then land signed in. */
export function InviteForm({ token }: { token: string }) {
  const { act, request, setError } = useWorkspace();
  const router = useRouter();
  const [role, setRole] = useState<string | null>(null);
  const [invalid, setInvalid] = useState('');
  const path = `/auth/invite/${encodeURIComponent(token)}`;
  useEffect(() => {
    request(path).then(
      (invite: { role: string }) => setRole(invite.role),
      (e: Error) => setInvalid(e.message),
    );
  }, [request, path]);
  if (invalid)
    return (
      <main className="flex h-screen items-center justify-center bg-bg text-text">
        <p role="alert" className="text-sm text-status-stopped">
          {invalid}
        </p>
      </main>
    );
  if (!role) return <Boot error="" />;
  return (
    <AuthCard
      title="Join the workspace"
      subtitle={`You were invited as ${role}. Choose how you sign in.`}
      submit="Join workspace"
      onSubmit={(values) => {
        if (values.get('password') !== values.get('repeat'))
          return setError('The passwords do not match');
        return act(async () => {
          await request(path, {
            username: values.get('username'),
            password: values.get('password'),
          });
          router.replace('/office');
        });
      }}
    >
      <Field label="Username" name="username" autoComplete="username" minLength={3} />
      <Field
        label="Password"
        name="password"
        type="password"
        autoComplete="new-password"
        minLength={12}
        hint="At least 12 characters."
      />
      <Field label="Repeat password" name="repeat" type="password" autoComplete="new-password" />
    </AuthCard>
  );
}
