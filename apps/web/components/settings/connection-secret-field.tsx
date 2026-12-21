'use client';
import { Field } from '../shell/common';

/**
 * The pasted secret of a connection, sealed in the browser before it is sent (#219). A GitHub App
 * (#8) takes its private key, a multi-line PEM, so it gets a text area.
 */
export function SecretField({
  kind,
  stored,
  sealKey,
  rekey,
  hint,
}: {
  kind: string;
  stored: boolean;
  sealKey: boolean;
  rekey: boolean;
  hint?: string | null;
}) {
  const app = kind === 'github_app';
  const props = {
    name: 'secret',
    autoComplete: 'off',
    spellCheck: false,
    required: !stored,
    placeholder: stored
      ? app
        ? 'Stored private key'
        : `Stored key ending ${hint ?? '····'}`
      : app
        ? '-----BEGIN RSA PRIVATE KEY-----'
        : '',
  };
  return (
    <Field
      label={
        stored
          ? `Replace ${app ? 'private key' : 'secret'} (optional)`
          : app
            ? 'Private key (.pem)'
            : 'Secret'
      }
      hint={
        !sealKey
          ? 'The runner has not reported its key yet: start it (pnpm runner), or use an environment variable.'
          : rekey
            ? 'The runner key changed: paste the key again.'
            : 'Encrypted in this browser to the runner; Crewfloor stores only ciphertext and never shows the key again.'
      }
    >
      {app ? (
        <textarea rows={4} maxLength={8000} className="font-mono text-xs" {...props} />
      ) : (
        <input type="password" maxLength={8000} {...props} />
      )}
    </Field>
  );
}
