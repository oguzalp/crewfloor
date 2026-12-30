'use client';
import { installedWebExtensions } from './installed';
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
export function ExtensionProjectSettings({
  project,
}: {
  project: { id: string; name: string; path: string };
}) {
  return installedWebExtensions.map(
    ({ manifest, projectSettings: Section }) =>
      Section && (
        <section key={manifest.id} aria-label={manifest.name} className="contents">
          <h3 className="text-sm font-semibold">{manifest.name}</h3>
          <Section project={project} />
        </section>
      ),
  );
}
