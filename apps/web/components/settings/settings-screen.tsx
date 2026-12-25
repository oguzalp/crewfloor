'use client';
import Link from 'next/link';
import { Suspense, type ReactNode } from 'react';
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
import { PriceBookPanel } from './price-book-panel';
import { ProjectsPanel } from './projects-panel';
import { ProvidersPanel } from './providers-panel';
import { RunnersPanel } from './runners-panel';
import { settingsSection, settingsSections, visibleSections } from './settings-sections';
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
  prices: () => <PriceBookPanel />,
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

/**
 * Settings (#189): a section list on the left and one section at a time, each
 * at its own URL. Measured on the page, not the window (the side panel takes
 * room): below 1000px the list becomes a scrolling row of tabs on top.
 */
export function SettingsScreen({ section }: { section: string }) {
  const current = settingsSection(section) ?? settingsSections[0];
  const sections = visibleSections(useAuthUser()?.role);
  return (
    <div className="@container flex flex-col gap-4 p-6">
      {/* The panel carries the section name as its heading. */}
      <h1 className="text-title font-semibold">Settings</h1>
      <div className="flex flex-col gap-6 @min-[1000px]:flex-row @min-[1000px]:items-start">
        <nav
          aria-label="Settings sections"
          className="flex shrink-0 gap-1 overflow-x-auto border-b border-line pb-2 @min-[1000px]:sticky @min-[1000px]:top-0 @min-[1000px]:w-52 @min-[1000px]:flex-col @min-[1000px]:border-b-0 @min-[1000px]:pb-0"
        >
          {sections.map((s) => (
            <Link
              key={s.id}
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
          ))}
        </nav>
        <div className="flex min-w-0 max-w-5xl flex-1 flex-col gap-4">
          <p className="text-sm text-muted">{current.description}</p>
          {sections.includes(current) && panels[current.id]()}
        </div>
      </div>
    </div>
  );
}
