'use client';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Github } from 'lucide-react';
import { Field } from '../shell/common';
import { FormDialog } from '../shell/form-dialog';
import { useWorkspace } from '../shell/workspace';

type Setup = {
  status: 'started' | 'converting' | 'done' | 'failed';
  name: string;
  slug: string | null;
  installUrl: string | null;
  error: string | null;
};

/** Posts GitHub's manifest form in this tab: GitHub shows the App, then sends the browser back. */
function postToGithub(action: string, manifest: string) {
  const form = document.createElement('form');
  form.method = 'post';
  form.action = action;
  const input = document.createElement('input');
  input.type = 'hidden';
  input.name = 'manifest';
  input.value = manifest;
  form.append(input);
  document.body.append(form);
  form.submit();
}

/** #8c: after GitHub sends the browser back, the setup's progress and the Install link. */
export function GithubAppSetupStatus() {
  const { request } = useWorkspace();
  const back = useSearchParams().get('githubApp');
  const [setup, setSetup] = useState<Setup | null>(null);
  // Polls until the runner has made the connection or failed.
  useEffect(() => {
    if (back !== 'created') return;
    let stop = false;
    const tick = async () => {
      const next = (await request('/github-app/setup').catch(() => null)) as Setup | null;
      if (stop) return;
      setSetup(next);
      if (next?.status === 'converting' || next?.status === 'started') setTimeout(tick, 2000);
    };
    void tick();
    return () => {
      stop = true;
    };
  }, [back, request]);
  if (back === 'expired')
    return (
      <p className="alert error mx-3" role="alert">
        The GitHub App link expired or was already used. Create the App again.
      </p>
    );
  if (back !== 'created' || !setup) return null;
  return (
    <p className={`alert mx-3${setup.status === 'failed' ? ' error' : ''}`} role="status">
      {setup.status === 'done' && setup.installUrl ? (
        <>
          GitHub App {setup.slug} is connected.{' '}
          <a href={setup.installUrl} target="_blank" rel="noreferrer">
            Install it on your repositories
          </a>
          , then pick it as a project&apos;s code host connection.
        </>
      ) : setup.status === 'failed' ? (
        setup.error
      ) : (
        'The runner is fetching the new GitHub App…'
      )}
    </p>
  );
}

/** #8c: "Create GitHub App": GitHub's manifest flow with the permissions Crewfloor needs. */
export function GithubAppSetup() {
  const { request } = useWorkspace();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="text-button" onClick={() => setOpen(true)}>
        <Github size={14} /> Create GitHub App
      </button>
      <FormDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Create GitHub App"
        description="GitHub creates the App with the permissions Crewfloor needs; its private key is sealed on the runner."
        submitLabel="Continue on GitHub"
        message="Opening GitHub"
        onSubmit={async (form) => {
          const org = String(form.get('org') ?? '').trim() || null;
          const name = String(form.get('name') ?? '').trim();
          const { action, manifest } = (await request('/github-app/setup', { name, org })) as {
            action: string;
            manifest: string;
          };
          postToGithub(action, manifest);
        }}
      >
        <Field label="App name (unique on GitHub)">
          <input name="name" required maxLength={34} placeholder="my-crewfloor" />
        </Field>
        <Field label="Organization (optional)">
          <input name="org" placeholder="Leave empty for your own account" />
        </Field>
      </FormDialog>
    </>
  );
}
