'use client';
import { useState } from 'react';
import { sealSecret, type SealKey } from '@crewfloor/shared';
import { Field } from '../shell/common';
import { FormDialog } from '../shell/form-dialog';
import { useWorkspace } from '../shell/workspace';
import { SelectField } from '../ui/select-field';
import { SecretField } from './connection-secret-field';
import { basePlaceholders, connectionKinds, envPlaceholders } from './connection-kinds';

export { connectionKinds };

type Row = Record<string, any>;

const sources = [
  ['sealed', 'Paste key'],
  ['env', 'Environment variable'],
] as const;

/**
 * Add or edit a connection. A pasted key is sealed here, in the browser, to the runner's public
 * key (#219): the API and database only ever see ciphertext. An environment variable connection
 * holds the variable's name. Kind is read-only on edit: changing it could break its agents.
 */
export function ConnectionDialog({
  open,
  connection,
  onClose,
}: {
  open: boolean;
  connection: Row | null;
  onClose: () => void;
}) {
  const { request, snapshot } = useWorkspace();
  const sealKey = snapshot.settings.runner?.sealKey as SealKey | undefined;
  const [kind, setKind] = useState('anthropic_key');
  const [source, setSource] = useState<string>(connection?.credentialSource ?? 'sealed');
  const current = connection?.kind ?? kind;
  const local = current.endsWith('_local_login');
  // #9: an OAuth connection holds no key to edit; new tokens come from Reconnect.
  const oauth = connection?.credentialSource === 'oauth';
  // A stored key still opens on this runner; otherwise it must be pasted again.
  const stored = connection?.credentialSource === 'sealed' && connection.keyId === sealKey?.keyId;
  const credential = async (form: FormData) => {
    if (local) return { credentialRef: null };
    if (source === 'env') {
      const credentialRef = String(form.get('credentialRef') ?? '').trim() || null;
      const none = { sealedSecret: null, keyId: null, secretHint: null };
      return { credentialSource: 'env', credentialRef, ...none };
    }
    const secret = String(form.get('secret') ?? '').trim();
    if (!secret) return {};
    if (!sealKey) throw new Error('Start the runner first: the key is sealed to it');
    return {
      credentialSource: 'sealed',
      credentialRef: null,
      sealedSecret: await sealSecret(secret, sealKey),
      keyId: sealKey.keyId,
      // Short keys get no hint, so it never gives away a large part of one; a PEM's end is no hint.
      secretHint: secret.length > 8 && current !== 'github_app' ? secret.slice(-4) : null,
    };
  };
  const submit = async (form: FormData) => {
    const text = (name: string) => String(form.get(name) ?? '').trim() || null;
    if (oauth) return request(`/connections/${connection.id}`, { name: text('name') }, 'PATCH');
    const body = {
      name: text('name'),
      ...(await credential(form)),
      baseUrl: current in basePlaceholders ? text('baseUrl') : null,
      appId: current === 'github_app' ? text('appId') : null,
    };
    return connection
      ? request(`/connections/${connection.id}`, body, 'PATCH')
      : request('/connections', { ...body, kind: current });
  };
  return (
    <FormDialog
      // Remount per connection so the uncontrolled fields show its values.
      key={connection?.id ?? 'new'}
      open={open}
      onClose={onClose}
      title={connection ? 'Edit connection' : 'Add connection'}
      message={connection ? 'Connection saved' : 'Connection added'}
      onSubmit={submit}
    >
      <Field label="Name">
        <input name="name" required defaultValue={connection?.name} placeholder="Work Anthropic" />
      </Field>
      <Field label="Kind">
        <SelectField
          name="kind"
          value={current}
          disabled={!!connection}
          onChange={(e) => setKind(e.target.value)}
        >
          {Object.entries(connectionKinds).map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </SelectField>
      </Field>
      {!local && !oauth && (
        <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
          <legend className="mb-2 text-label font-medium">Key source</legend>
          <div className="flex gap-1">
            {sources.map(([value, label]) => (
              <label
                key={value}
                className="relative cursor-pointer rounded-control border border-line px-2 py-1 text-sm has-checked:border-accent has-checked:text-accent has-focus-visible:outline-2"
              >
                <input
                  type="radio"
                  className="sr-only"
                  name="credentialSource"
                  checked={source === value}
                  onChange={() => setSource(value)}
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {!local && source === 'sealed' && (
        <SecretField
          kind={current}
          stored={stored}
          sealKey={!!sealKey}
          rekey={connection?.credentialSource === 'sealed' && !stored}
          hint={connection?.secretHint}
        />
      )}
      {current === 'github_app' && (
        <Field label="App ID" hint="On the App's settings page, under About.">
          <input
            name="appId"
            required
            inputMode="numeric"
            pattern="[0-9]{1,12}"
            defaultValue={connection?.appId ?? ''}
          />
        </Field>
      )}
      {!local && source === 'env' && (
        <Field
          label="Environment variable name"
          hint="Add NAME=… to the host .env, then restart the runner (pnpm runner). Never paste the key here."
        >
          <input
            name="credentialRef"
            type="text"
            autoComplete="off"
            spellCheck={false}
            required
            // A hint only; the API's schema is the boundary.
            pattern="[A-Z][A-Z0-9_]{0,63}"
            title="An environment variable name such as ANTHROPIC_API_KEY"
            defaultValue={connection?.credentialRef ?? ''}
            placeholder={envPlaceholders[current] ?? 'ANTHROPIC_API_KEY'}
          />
        </Field>
      )}
      {current in basePlaceholders && (
        <Field
          label={
            current === 'gitlab_token' ? 'GitLab URL (self-managed only)' : 'Base URL (optional)'
          }
        >
          <input
            name="baseUrl"
            type="url"
            defaultValue={connection?.baseUrl ?? ''}
            placeholder={basePlaceholders[current]}
          />
        </Field>
      )}
    </FormDialog>
  );
}
