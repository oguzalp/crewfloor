'use client';
import { useCallback, useEffect, useState } from 'react';
import { StickyNote } from 'lucide-react';
import {
  Button,
  Field,
  PanelHeading,
  useWorkspace,
  type WebExtension,
} from '@crewfloor/web/extension';
import manifest from './crewfloor-extension.json' with { type: 'json' };

function Settings() {
  const { request, act } = useWorkspace();
  const [hosts, setHosts] = useState<{ hostname: string }[]>([]);
  const load = useCallback(
    () => request('/extensions/example-notes/hosts').then(setHosts, () => setHosts([])),
    [request],
  );
  useEffect(() => void load(), [load]);
  const scan = () =>
    act(() => request('/extensions/example-notes/scan', {}), 'The runner looks again');
  return (
    <section className="panel">
      <PanelHeading title="Hosts" count={hosts.length} />
      <div className="flex items-center gap-[13px] px-3 pb-3 text-sm">
        <span className="flex-1">{hosts.map((x) => x.hostname).join(', ') || 'None yet'}</span>
        <Button variant="outline" onClick={() => void scan()}>
          Look again
        </Button>
      </div>
    </section>
  );
}

function ProjectNote({ project }: { project: { id: string; name: string } }) {
  const { request, act } = useWorkspace();
  const url = `/extensions/example-notes/notes/${project.id}`;
  const [note, setNote] = useState('');
  useEffect(
    () =>
      void request(url).then(
        (x: { text: string }) => setNote(x.text),
        () => {},
      ),
    [request, url],
  );
  return (
    <Field label="Note" hint="Every run of this project reads it.">
      <input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => note && void act(() => request(url, { text: note }, 'PUT'), 'Note saved')}
      />
    </Field>
  );
}

export const exampleWebExtension: WebExtension = {
  manifest,
  icon: StickyNote,
  settings: Settings,
  projectSettings: ProjectNote,
  usesProject: ({ id }, request) =>
    request(`/extensions/example-notes/notes/${id}`).then(
      () => true,
      () => false,
    ),
};
