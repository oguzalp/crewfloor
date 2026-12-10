'use client';
import { AuthCard, Field } from './login';
import { useWorkspace } from './workspace';

/** First run (#135): APP_TOKEN from .env proves this is the owner, then the account is created. */
export function SetupForm() {
  const { act, request, setError } = useWorkspace();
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
        hint="APP_TOKEN from your local .env file; needed once."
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
