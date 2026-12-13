'use client';
import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { apiTokenScopes, type CreatedApiToken } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { Field } from '../shell/common';
import { FormDialog } from '../shell/form-dialog';
import { useWorkspace } from '../shell/workspace';
import { defaultScopes, scopeLabels, setupSnippets } from './api-tokens';
import { SelectField } from '../ui/select-field';

/** Name, scopes and expiry for a new token; the API answers with the raw token once. */
export function CreateTokenDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (token: CreatedApiToken) => void;
}) {
  const { request } = useWorkspace();
  const submit = async (form: FormData) => {
    const expiry = String(form.get('expiry'));
    onCreated(
      await request('/api-tokens', {
        name: String(form.get('name') ?? '').trim(),
        scopes: form.getAll('scopes'),
        expiresInDays: expiry === 'never' ? null : Number(expiry),
      }),
    );
  };
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Create API token"
      description="Use it as a Bearer token for the REST API and the MCP endpoint. It is shown once."
      submitLabel="Create token"
      message="Token created"
      onSubmit={submit}
    >
      <Field label="Name" hint="Where you use it, for example: Claude Code on my laptop.">
        <input name="name" required maxLength={80} autoComplete="off" />
      </Field>
      <fieldset className="flex flex-col gap-2 text-sm">
        <legend className="mb-2 font-medium">Scopes</legend>
        {apiTokenScopes.map((scope) => (
          <label key={scope} className="flex items-start gap-3">
            <input
              type="checkbox"
              name="scopes"
              value={scope}
              className="mt-0.5 size-4 accent-accent"
              defaultChecked={defaultScopes.includes(scope)}
            />
            <span className="flex flex-col">
              <code>{scope}</code>
              <span className="text-muted">{scopeLabels[scope]}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <Field label="Expires">
        <SelectField name="expiry" defaultValue="90">
          <option value="30">In 30 days</option>
          <option value="90">In 90 days</option>
          <option value="never">Never</option>
        </SelectField>
      </Field>
    </FormDialog>
  );
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => setState('copied'),
      () => setState('failed'),
    );
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-label={label}
      onClick={() => void copy()}
    >
      {state === 'copied' ? <Check size={14} /> : <Copy size={14} />}
      {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed: select the text' : 'Copy'}
    </Button>
  );
}

function Snippet({ title, text }: { title: string; text: string }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between">
        <strong className="text-sm">{title}</strong>
        <CopyButton text={text} label={`Copy ${title} setup`} />
      </div>
      <pre className="rounded border border-line bg-panel-2 p-2">{text}</pre>
    </div>
  );
}

/** Shows the raw token once. It lives only in this dialog's props, never in storage or a URL. */
export function ShownOnceDialog({
  created,
  onClose,
}: {
  created: CreatedApiToken | null;
  onClose: () => void;
}) {
  // Only rendered with a created token, which happens in the browser after a click.
  const snippets = setupSnippets(
    typeof window === 'undefined' ? 'http://localhost' : window.location.origin,
  );
  return (
    <Dialog
      open={!!created}
      onOpenChange={(v) => !v && onClose()}
      title={`Token "${created?.name ?? ''}" created`}
      description="Copy it now. Crewfloor stores only a hash and cannot show it again."
    >
      {created && (
        <div className="dialog-form">
          <Field label="Token">
            <input readOnly value={created.token} className="font-mono" spellCheck={false} />
          </Field>
          <CopyButton text={created.token} label="Copy token" />
          <p className="subtle">
            Put it in your shell profile as <code>export CREWFLOOR_TOKEN=…</code>, then add
            Crewfloor to your agent:
          </p>
          <Snippet title="Claude Code" text={snippets.claude} />
          <Snippet title="Codex (~/.codex/config.toml)" text={snippets.codex} />
          <div className="dialog-actions">
            <Button type="button" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
