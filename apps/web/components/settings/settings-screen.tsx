'use client';
import Link from 'next/link';
import { notFound, useRouter } from 'next/navigation';
import { Fragment, Suspense, type ReactNode } from 'react';
import { ExtensionPanel } from '../extensions/extension-panel';
import { installedWebExtensions } from '../extensions/installed';
import { SelectField } from '../ui/select-field';
import { cn } from '../ui/utils';
import { AccountPanel } from './account-panel';
import { ApiTokensPanel } from './api-tokens-panel';
import { AuditPanel } from './audit-panel';
import { BackupPanel } from './backup-panel';
import { ConnectionsPanel } from './connections-panel';
import { DoctorPanel } from './doctor-panel';
import { MembersPanel } from './members-panel';
import { NotificationsPanel } from './notifications-panel';
import { PoliciesPanel } from './policies-panel';
import { ModelsPanel } from './models-panel';
import { ProjectsPanel } from './projects-panel';
import { ProvidersPanel } from './providers-panel';
import { RunnersPanel } from './runners-panel';
import {
  EXTENSION_PREFIX,
  settingsSection,
  visibleSections,
  type SettingsSection,
} from './settings-sections';
import { StoragePanel } from './storage-panel';
import { TrackersPanel } from './trackers-panel';
import { useAuthUser } from './use-auth-user';
import { VoicePanel } from './voice-panel';

const panels: Record<string, () => ReactNode> = {
  projects: () => <ProjectsPanel />,
  connections: () => <ConnectionsPanel />,
  trackers: () => <TrackersPanel />,
  runtimes: () => <ProvidersPanel />,
  runners: () => <RunnersPanel />,
  'api-tokens': () => <ApiTokensPanel />,
  models: () => <ModelsPanel />,
  policies: () => <PoliciesPanel />,
  notifications: () => <NotificationsPanel />,
  // DoctorPanel reads ?agent=, which needs a Suspense boundary.
  doctor: () => (
    <Suspense>
      <DoctorPanel />
    </Suspense>
  ),
  voice: () => <VoicePanel />,
  backup: () => <BackupPanel />,
  members: () => <MembersPanel />,
  audit: () => <AuditPanel />,
  account: () => <AccountPanel />,
  storage: () => <StoragePanel />,
};

/** One page per extension (#17), after core's sections. */
const extensionSections: SettingsSection[] = installedWebExtensions.map(({ manifest, icon }) => ({
  id: EXTENSION_PREFIX + manifest.id,
  label: manifest.name,
  description: manifest.description,
  icon,
  extension: true,
}));

/**
 * Settings (#189): a section list on the left and one section at a time, each
 * at its own URL. Measured on the page, not the window (the side panel takes
 * room): below 1000px the list becomes tabs on top that wrap, so all of them
 * show (#228), and below 600px one select.
 */
export function SettingsScreen({ section }: { section: string }) {
  const router = useRouter();
  const current = settingsSection(section) ?? extensionSections.find((s) => s.id === section);
  const sections = [...visibleSections(useAuthUser()?.role), ...extensionSections];
  if (!current) notFound();
  return (
    <div className="@container flex flex-col gap-4 p-6">
      {/* The panel carries the section name as its heading. */}
      <h1 className="text-title font-semibold">Settings</h1>
      <div className="flex flex-col gap-6 @min-[1000px]:flex-row @min-[1000px]:items-start">
        <div className="flex flex-col @min-[600px]:hidden">
          <SelectField
            aria-label="Settings section"
            value={current.id}
            onChange={(e) => router.push(`/settings/${e.target.value}`)}
          >
            {sections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </SelectField>
        </div>
        <nav
          aria-label="Settings sections"
          className="hidden shrink-0 flex-wrap gap-1 border-b border-line pb-2 @min-[600px]:flex @min-[1000px]:sticky @min-[1000px]:top-0 @min-[1000px]:w-52 @min-[1000px]:flex-col @min-[1000px]:flex-nowrap @min-[1000px]:border-b-0 @min-[1000px]:pb-0"
        >
          {sections.map((s, i) => (
            <Fragment key={s.id}>
              {s.extension && !sections[i - 1].extension && (
                <span className="hidden px-3 pt-4 pb-1 text-xs text-faint @min-[1000px]:block">
                  Extensions
                </span>
              )}
              <Link
                href={`/settings/${s.id}`}
                aria-current={s.id === current.id ? 'page' : undefined}
                className={cn(
                  'flex h-9 shrink-0 items-center gap-3 rounded-control px-3 text-sm whitespace-nowrap text-muted hover:bg-panel-2 hover:text-text',
                  s.id === current.id && 'bg-panel-2 font-medium text-text',
                )}
              >
                <s.icon size={16} className="shrink-0" />
                {s.label}
              </Link>
            </Fragment>
          ))}
        </nav>
        <div className="flex min-w-0 max-w-5xl flex-1 flex-col gap-4">
          <p className="text-sm text-muted">{current.description}</p>
          {sections.includes(current) &&
            (current.extension ? (
              <ExtensionPanel id={current.id.slice(EXTENSION_PREFIX.length)} />
            ) : (
              panels[current.id]()
            ))}
        </div>
      </div>
    </div>
  );
}
