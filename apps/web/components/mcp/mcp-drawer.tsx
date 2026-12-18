'use client';
import { useState } from 'react';
import { Loader2, ShieldCheck } from 'lucide-react';
import { Button } from '../ui/button';
import { Drawer } from '../ui/drawer';
import { useWorkspace } from '../shell/workspace';
import { EditorField } from '../agents/editor-field';
import { issuesByField } from '../agents/agent-form';
import { formToBody, serverToForm, type McpForm, type McpServerRow } from './mcp-format';
import { RefRows } from './ref-rows';

const transports = [
  ['stdio', 'stdio (local command)'],
  ['http', 'HTTP'],
] as const;

/** Add (`server: null`) or edit one registry server; a refused delete shows inline. */
export function McpDrawer({
  server,
  onClose,
}: {
  server: McpServerRow | null;
  onClose: () => void;
}) {
  const { request, refresh } = useWorkspace();
  const [form, setForm] = useState<McpForm>(() => serverToForm(server));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<McpForm>) => setForm((f) => ({ ...f, ...patch }));
  const stdio = form.transport === 'stdio';

  const run = async (call: () => Promise<unknown>) => {
    setSaving(true);
    setErrors({});
    try {
      await call();
      await refresh();
      onClose();
    } catch (e: any) {
      setErrors(e.issues?.length ? issuesByField(e.issues) : { '': e.message });
    } finally {
      setSaving(false);
    }
  };
  const save = () =>
    run(() =>
      server
        ? request(`/mcp-servers/${server.id}`, formToBody(form), 'PATCH')
        : request('/mcp-servers', formToBody(form)),
    );
  const remove = () => {
    if (server && confirm(`Delete ${server.name}?`))
      void run(() => request(`/mcp-servers/${server.id}`, undefined, 'DELETE'));
  };

  return (
    <Drawer
      open
      onOpenChange={(open) => !open && onClose()}
      title={server ? server.name : 'New MCP server'}
      resizeKey="mcp"
    >
      <form
        className="dialog-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {errors[''] && (
          <div className="alert error" role="alert">
            {errors['']}
          </div>
        )}
        <EditorField label="Name" error={errors.name} hint="Lowercase, such as github">
          <input
            className="font-mono"
            required
            value={form.name}
            spellCheck={false}
            onChange={(e) => set({ name: e.target.value })}
          />
        </EditorField>
        <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
          <legend className="mb-2 text-label font-medium">Transport</legend>
          <div className="flex gap-1">
            {transports.map(([value, label]) => (
              <label
                key={value}
                className="relative cursor-pointer rounded-control border border-line px-2 py-1 text-sm has-checked:border-accent has-checked:text-accent has-focus-visible:outline-2"
              >
                <input
                  type="radio"
                  className="sr-only"
                  name="transport"
                  checked={form.transport === value}
                  onChange={() => set({ transport: value })}
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        {stdio ? (
          <>
            <EditorField label="Command" error={errors.command}>
              <input
                className="font-mono"
                value={form.command}
                spellCheck={false}
                placeholder="npx"
                onChange={(e) => set({ command: e.target.value })}
              />
            </EditorField>
            <EditorField label="Arguments" error={errors.args} hint="One argument per line.">
              <textarea
                rows={3}
                className="font-mono"
                value={form.args}
                spellCheck={false}
                placeholder={'-y\n@modelcontextprotocol/server-github'}
                onChange={(e) => set({ args: e.target.value })}
              />
            </EditorField>
            <RefRows
              label="Environment variable"
              rows={form.envRefs}
              namePlaceholder="GITHUB_TOKEN"
              error={errors.envRefs}
              onChange={(envRefs) => set({ envRefs })}
            />
          </>
        ) : (
          <>
            <EditorField label="URL" error={errors.url}>
              <input
                type="url"
                value={form.url}
                placeholder="https://mcp.example.com/mcp"
                onChange={(e) => set({ url: e.target.value })}
              />
            </EditorField>
            <RefRows
              label="Header"
              rows={form.headerRefs}
              namePlaceholder="X-Api-Key"
              error={errors.headerRefs}
              onChange={(headerRefs) => set({ headerRefs })}
            />
            <EditorField
              label="Bearer token variable"
              error={errors.bearerTokenRef}
              hint="Sent as Authorization: Bearer <value>."
            >
              <input
                className="font-mono"
                value={form.bearerTokenRef}
                spellCheck={false}
                autoComplete="off"
                placeholder="GITHUB_TOKEN"
                onChange={(e) => set({ bearerTokenRef: e.target.value })}
              />
            </EditorField>
          </>
        )}
        <p className="flex items-center gap-2 text-sm text-muted">
          <ShieldCheck size={14} /> Values stay on the runner host; enter the name of an environment
          variable, never the secret.
        </p>
        <div className="dialog-actions">
          {server && (
            <Button
              type="button"
              variant="destructive"
              className="mr-auto"
              disabled={saving}
              onClick={remove}
            >
              Delete
            </Button>
          )}
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={saving}>
            {saving ? <Loader2 size={15} className="spin" /> : server ? 'Save' : 'Add server'}
          </Button>
        </div>
      </form>
    </Drawer>
  );
}
