'use client';
import { useEffect, useState } from 'react';
import { Field } from '../shell/common';
import { useWorkspace } from '../shell/workspace';
import { Button } from '../ui/button';
import { Drawer } from '../ui/drawer';
import { SelectField } from '../ui/select-field';
import { ImportSearch } from './import-search';

type Source = { id: string; name: string; kind: string; archivedAt?: string | null };

/** One issue link or key; the API finds which tracker it belongs to. */
function PasteLink() {
  const { request } = useWorkspace();
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState({ text: '', failed: false });
  const submit = async () => {
    setBusy(true);
    setResult({ text: '', failed: false });
    try {
      const done = await request('/task-imports', { link });
      const text = done.added
        ? `Importing "${done.title}" from ${done.sourceName}.`
        : `"${done.title}" was already picked; nothing changed.`;
      setResult({ text, failed: false });
      setLink('');
    } catch (e) {
      setResult({ text: e instanceof Error ? e.message : String(e), failed: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="dialog-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Field label="Paste a link" hint="An issue or page URL, or a key such as ENG-123.">
        <input value={link} maxLength={1000} onChange={(e) => setLink(e.target.value)} />
      </Field>
      <Button variant="outline" disabled={busy || !link.trim()}>
        {busy ? 'Looking…' : 'Import link'}
      </Button>
      {result.text && (
        <div
          className={result.failed ? 'alert error' : 'form-info'}
          role={result.failed ? 'alert' : 'status'}
        >
          {result.text}
        </div>
      )}
    </form>
  );
}

function Trackers() {
  const { request } = useWorkspace();
  const [sources, setSources] = useState<Source[]>();
  const [picked, setPicked] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    request('/task-sources')
      .then((rows: Source[]) => setSources(rows.filter((x) => x.kind !== 'local' && !x.archivedAt)))
      .catch((e: Error) => setError(e.message));
  }, [request]);
  if (error)
    return (
      <div className="alert error" role="alert">
        {error}
      </div>
    );
  if (!sources) return <small role="status">Loading trackers…</small>;
  if (!sources.length) return <p>Add a tracker in Settings → Trackers first.</p>;
  const sourceId = picked || sources[0].id;
  return (
    <>
      <PasteLink />
      <Field label="Tracker">
        <SelectField value={sourceId} onChange={(e) => setPicked(e.target.value)}>
          {sources.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </SelectField>
      </Field>
      <ImportSearch key={sourceId} sourceId={sourceId} />
    </>
  );
}

export function ImportDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Drawer
      open={open}
      onOpenChange={(v) => !v && onClose()}
      title="Import from a tracker"
      size="lg"
      resizeKey="import"
      description="Picked items stay in sync with the tracker."
    >
      <div className="drawer-body">
        <Trackers />
      </div>
    </Drawer>
  );
}
