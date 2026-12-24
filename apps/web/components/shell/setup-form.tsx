'use client';
import { useEffect, useState } from 'react';
import { AuthCard, Field } from './login';
import { useWorkspace } from './workspace';

/** `crewfloor start` (#165) opens `/#setup=<token>`; what follows `#` never reaches a server. */
const tokenFromAddress = () =>
  new URLSearchParams(window.location.hash.slice(1)).get('setup') ?? undefined;

/** First run (#135): APP_TOKEN from .env proves this is the owner, then the account is created. */
export function SetupForm() {
  const { act, request, setError } = useWorkspace();
  const [token] = useState(tokenFromAddress);
  useEffect(() => {
    if (token) window.history.replaceState(null, '', window.location.pathname);
  }, [token]);
  return (
    <AuthCard
      title="Create your account"
      subtitle="One account for this workspace. You sign in with it from now on."
      submit="Create account"
      onSubmit={(values) => {
        if (values.get('password') !== values.get('repeat'))
          return setError('The passwords do not match');
        return act(() =>
          request('/auth/setup', {
            appToken: values.get('appToken'),
            username: values.get('username'),
            password: values.get('password'),
          }),
        );
      }}
    >
      <Field
        label="Setup token"
        name="appToken"
        type="password"
        autoComplete="off"
        defaultValue={token}
        hint="crewfloor start shows it. In a clone it is APP_TOKEN in .env. Needed once."
      />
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
