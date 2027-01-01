'use client';
import { useEffect, useState } from 'react';
import { useWorkspace } from '../shell/workspace';
import { Button } from '../ui/button';
import { installedWebExtensions, type ExtensionProject } from './installed';
import { ExtensionTeam } from './extension-team';

/** An extension's page in Settings (#17): its own part, then the team it brings. */
export function ExtensionPanel({ id }: { id: string }) {
  const extension = installedWebExtensions.find((x) => x.manifest.id === id)!;
  const Settings = extension.settings;
  return (
    <>
      {Settings && <Settings />}
      <ExtensionTeam extensionId={id} />
    </>
  );
}

/** The sections extensions add to a project's settings (#17). */
export function ExtensionProjectSettings({ project }: { project: ExtensionProject }) {
  return installedWebExtensions.map(
    (x) =>
      x.projectSettings && <ProjectSection key={x.manifest.id} extension={x} project={project} />,
  );
}

/** One extension's section, or the button that opens it when the project does not use it. */
function ProjectSection({
  extension: { manifest, projectSettings, usesProject },
  project,
}: {
  extension: (typeof installedWebExtensions)[number];
  project: ExtensionProject;
}) {
  const { request } = useWorkspace();
  const [open, setOpen] = useState<boolean | null>(usesProject ? null : true);
  const { id, name, path } = project;
  useEffect(() => {
    let current = true;
    // Without an answer the section is shown: it says itself what is wrong.
    usesProject?.({ id, name, path }, request)
      .catch(() => true)
      .then((used) => current && setOpen((now) => now || used));
    return () => void (current = false);
  }, [usesProject, request, id, name, path]);
  const Section = projectSettings!;
  if (open === null) return null;
  if (!open)
    return (
      <Button variant="outline" className="self-start" onClick={() => setOpen(true)}>
        Use {manifest.name} in this project
      </Button>
    );
  return (
    <section aria-label={manifest.name} className="contents">
      <h3 className="text-sm font-semibold">{manifest.name}</h3>
      <Section project={project} />
    </section>
  );
}
