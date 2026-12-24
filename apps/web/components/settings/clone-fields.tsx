'use client';
import { useState } from 'react';
import { defaultClonePath, parseCloneUrl } from '@crewfloor/shared';
import { Field } from '../shell/common';
import { useWorkspace } from '../shell/workspace';
import { SelectField } from '../ui/select-field';
import { CODE_HOST_KINDS } from './code-host-field';
import { liveRunners } from './runners';
import { RunnerSelect } from './runner-select';
import { useRunners } from './use-runners';

/** #7: the Clone from Git tab. The name and folder follow the address until they are edited. */
export function CloneFields() {
  const { snapshot } = useWorkspace();
  const runners = liveRunners(useRunners().runners ?? []);
  const [url, setUrl] = useState('');
  const [runnerId, setRunnerId] = useState<string | null>(null);
  // null = follow the address.
  const [name, setName] = useState<string | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const parsed = url.trim() ? parseCloneUrl(url) : null;
  const refused = typeof parsed === 'string' ? parsed : null;
  const repo = parsed && typeof parsed !== 'string' ? parsed.repo : null;
  const runner = runners.find((r) => (runnerId ? r.id === runnerId : r.isDefault));
  const path = folder ?? (repo ? defaultClonePath(runner?.projectRoots, repo) : null) ?? '';
  const connections = snapshot.connections.filter((c) => c.kind in CODE_HOST_KINDS);
  return (
    <>
      <Field
        label="Repository address"
        hint="Only clone repositories you trust: agents read the instructions and settings in them."
      >
        <input
          name="url"
          required
          spellCheck={false}
          placeholder="https://github.com/owner/repo.git"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
      </Field>
      {refused && (
        <p className="error-text text-sm" role="status">
          {refused}
        </p>
      )}
      <Field label="Project name">
        <input
          name="name"
          required
          maxLength={100}
          value={name ?? repo ?? ''}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field
        label="Sign in with"
        hint="A connection is also what merges and, for apps and OAuth sign-ins, pushes use."
      >
        <SelectField name="codeHostConnectionId" defaultValue="">
          <option value="">The Git sign-in of the runner host</option>
          {connections.map((c) => (
            <option key={c.id} value={c.id}>
              {CODE_HOST_KINDS[c.kind]}: {c.name}
            </option>
          ))}
        </SelectField>
      </Field>
      <p className="subtle text-sm" data-testid="clone-folder">
        {path ? (
          <>
            Folder: <code className="break-all">{path}</code>
          </>
        ) : (
          'The clone is made on the runner host, under PROJECT_ROOTS.'
        )}
      </p>
      <details>
        <summary className="cursor-pointer text-sm">Advanced</summary>
        <div className="flex flex-col gap-4 pt-3">
          <Field label="Branch or tag" hint="Empty: the repository's default branch.">
            <input name="branch" maxLength={200} spellCheck={false} placeholder="main" />
          </Field>
          <Field label="Folder" hint="A new folder inside PROJECT_ROOTS; its parent must exist.">
            <input
              name="path"
              value={path}
              onChange={(e) => setFolder(e.target.value || null)}
              placeholder="/Users/you/Projects/repo"
            />
          </Field>
          <RunnerSelect runners={runners} value={runner?.id ?? ''} onChange={setRunnerId} />
        </div>
      </details>
    </>
  );
}
