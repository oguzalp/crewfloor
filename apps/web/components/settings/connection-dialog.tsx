'use client';
import { useState } from 'react';
import { sealSecret, type SealKey } from '@crewfloor/shared';
import { Field } from '../shell/common';
import { FormDialog } from '../shell/form-dialog';
import { useWorkspace } from '../shell/workspace';
import { SelectField } from '../ui/select-field';

type Row = Record<string, any>;

export const connectionKinds: Record<string, string> = {
  anthropic_key: 'Anthropic API key',
  openrouter_key: 'OpenRouter API key',
  claude_local_login: 'Claude Code: your own CLI on this machine only',
  codex_local_login: 'Codex: your own CLI on this machine only',
  github_token: 'GitHub token (Issues read/write)',
  gitlab_token: 'GitLab access token (api scope: merge requests)',
  linear_key: 'Linear API key (issues read/write)',
  jira_token: 'Jira API token (issues read/write)',
  asana_token: 'Asana personal access token (tasks read/write)',
  notion_token: 'Notion integration token (pages read/update/comment)',
};
const envPlaceholders: Record<string, string> = {
  github_token: 'GITHUB_TOKEN',
  gitlab_token: 'GITLAB_TOKEN',
  linear_key: 'LINEAR_API_KEY',
  jira_token: 'JIRA_API_TOKEN',
  asana_token: 'ASANA_ACCESS_TOKEN',
  notion_token: 'NOTION_API_TOKEN',
};

const basePlaceholders: Record<string, string> = {
  openrouter_key: 'https://openrouter.ai/api/v1',
  gitlab_token: 'https://gitlab.com', // #75: empty = gitlab.com
};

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
      // Short keys get no hint, so it never gives away a large part of one.
      secretHint: secret.length > 8 ? secret.slice(-4) : null,
    };
  };
  const submit = async (form: FormData) => {
    const text = (name: string) => String(form.get(name) ?? '').trim() || null;
    const body = {
      name: text('name'),
      ...(await credential(form)),
      baseUrl: current in basePlaceholders ? text('baseUrl') : null,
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
      {!local && (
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
        <Field
          label={stored ? 'Replace secret (optional)' : 'Secret'}
          hint={
            !sealKey
              ? 'The runner has not reported its key yet: start it (pnpm runner), or use an environment variable.'
              : connection?.credentialSource === 'sealed' && !stored
                ? 'The runner key changed: paste the key again.'
                : 'Encrypted in this browser to the runner; Crewfloor stores only ciphertext and never shows the key again.'
          }
        >
          <input
            name="secret"
            type="password"
            autoComplete="off"
            spellCheck={false}
            required={!stored}
            maxLength={8000}
            placeholder={stored ? `Stored key ending ${connection?.secretHint ?? '····'}` : ''}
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
