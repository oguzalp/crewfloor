'use client';
import { useState } from 'react';
import { defaultProjectPath } from '@crewfloor/shared';
import { Field } from '../shell/common';
import { FormDialog } from '../shell/form-dialog';
import { useOpenPanelTab } from '../shell/side-panel';
import { useWorkspace } from '../shell/workspace';
import { SelectField } from '../ui/select-field';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import { liveRunners } from './runners';
import { useRunners } from './use-runners';

type Mode = 'new' | 'existing';

/** Add a project (#158): start a new one from a name, or connect a folder that exists. */
export function ProjectDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { request } = useWorkspace();
  const openPanelTab = useOpenPanelTab();
  const [mode, setMode] = useState<Mode>('new');
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Add a project"
      description="Start something new, or connect a folder you already have."
      submitLabel={mode === 'new' ? 'Create project' : 'Save'}
      message={mode === 'new' ? 'Project added; its folder is being made' : 'Saved'}
      onSubmit={async (form) => {
        if (mode === 'new') {
          const achieve = String(form.get('achieve') ?? '').trim();
          await request('/projects/new', {
            name: form.get('name'),
            achieve: achieve || undefined,
            // Absent: the API puts the folder under the runner's first PROJECT_ROOTS entry.
            path: form.get('path') || undefined,
            runnerId: form.get('runnerId') || undefined,
          });
          // The CEO's questions or plan arrive there once the folder is made.
          if (achieve) openPanelTab('ceo');
        } else
          await request('/projects', {
            name: form.get('name'),
            path: form.get('path'),
            // Absent (one runner): the API binds the default runner.
            runnerId: form.get('runnerId') || undefined,
          });
      }}
    >
      <Tabs value={mode} onValueChange={(v) => setMode(v as Mode)}>
        <TabsList aria-label="Kind of project">
          <TabsTrigger value="new">New project</TabsTrigger>
          <TabsTrigger value="existing">Existing folder</TabsTrigger>
        </TabsList>
        {/* Only the open tab is mounted, so only its fields are in the form. */}
        <TabsContent value="new" className="tabs-content flex flex-col gap-4 [&_.field]:mb-0">
          <NewProjectFields />
        </TabsContent>
        <TabsContent value="existing" className="tabs-content flex flex-col gap-4 [&_.field]:mb-0">
          <Field label="Project name">
            <input name="name" required placeholder="My application" />
          </Field>
          <Field
            label="Absolute path"
            hint="The host validates this path against PROJECT_ROOTS before execution."
          >
            <input name="path" required placeholder="/Users/you/Projects/my-app" />
          </Field>
          <RunnerField />
        </TabsContent>
      </Tabs>
    </FormDialog>
  );
}

function NewProjectFields() {
  const runners = liveRunners(useRunners().runners ?? []);
  const [name, setName] = useState('');
  const [runnerId, setRunnerId] = useState<string | null>(null);
  // null = follow the name.
  const [folder, setFolder] = useState<string | null>(null);
  const runner = runners.find((r) => (runnerId ? r.id === runnerId : r.isDefault));
  const suggested = name.trim() ? defaultProjectPath(runner?.projectRoots, name) : null;
  const path = folder ?? suggested ?? '';
  return (
    <>
      <Field label="Project name">
        <input
          name="name"
          required
          maxLength={100}
          placeholder="Autumn campaign"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field
        label="What do you want to achieve? (optional)"
        hint="Any kind of work: software, research, marketing. It becomes the first goal, and the CEO plans its first tasks for you to confirm."
      >
        <textarea name="achieve" rows={4} maxLength={5000} />
      </Field>
      <p className="subtle text-sm" data-testid="new-project-folder">
        {path ? (
          <>
            Folder: <code className="break-all">{path}</code>
          </>
        ) : (
          'The folder is made on the runner host, under PROJECT_ROOTS.'
        )}
      </p>
      <details>
        <summary className="cursor-pointer text-sm">Advanced</summary>
        <div className="flex flex-col gap-4 pt-3">
          <Field label="Folder" hint="A new folder inside PROJECT_ROOTS; its parent must exist.">
            <input
              name="path"
              value={path}
              onChange={(e) => setFolder(e.target.value || null)}
              placeholder="/Users/you/Projects/autumn-campaign"
            />
          </Field>
          {runners.length > 1 && (
            <Field label="Runner" hint="The machine whose runner works in this folder.">
              <SelectField
                name="runnerId"
                value={runner?.id ?? ''}
                onChange={(e) => setRunnerId(e.target.value)}
              >
                {runners.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </SelectField>
            </Field>
          )}
        </div>
      </details>
    </>
  );
}

/** Mounted only while the dialog is open, so the shell does not fetch runners on every page. */
function RunnerField() {
  const runners = liveRunners(useRunners().runners ?? []);
  if (runners.length < 2) return null;
  return (
    <Field label="Runner" hint="The machine whose runner works in this folder.">
      <SelectField name="runnerId" defaultValue={runners.find((r) => r.isDefault)?.id}>
        {runners.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      </SelectField>
    </Field>
  );
}
