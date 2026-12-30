import {
  Archive,
  Bell,
  CircleUser,
  Bot,
  Boxes,
  FolderGit2,
  HardDrive,
  KeyRound,
  ListChecks,
  Mic,
  Plug,
  ScrollText,
  Server,
  ShieldCheck,
  Stethoscope,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { roleRank, type Role } from '@crewfloor/shared';

/** Settings sub-pages (#189): each has its own URL, /settings/<id>. */
export type SettingsSection = {
  id: string;
  label: string;
  description: string;
  icon: LucideIcon;
  /** Shown only to this role and up; the API refuses the rest anyway (#66). */
  minRole?: Role;
  /** Added by an extension (#17); listed under a heading of its own. */
  extension?: boolean;
};

/** `/settings/ext-<id>` is an extension's page (#17), so its id never meets a section of core. */
export const EXTENSION_PREFIX = 'ext-';

export const settingsSections: SettingsSection[] = [
  {
    id: 'projects',
    label: 'Projects',
    description: 'Local folders agents work in, with their merge and CEO plan rules.',
    icon: FolderGit2,
  },
  {
    id: 'connections',
    label: 'Connections',
    description: 'Provider API keys the host runner resolves when a run starts.',
    icon: Plug,
  },
  {
    id: 'trackers',
    label: 'Trackers',
    description: 'Issue trackers whose issues become tasks, with their last sync and error.',
    icon: ListChecks,
  },
  {
    id: 'runtimes',
    label: 'Runtimes',
    description:
      'What the host runner reports: each runtime, whether it is ready, and the project roots.',
    icon: Bot,
  },
  {
    id: 'runners',
    label: 'Runners',
    description: 'Machines that run agents for your projects: their state, tokens and the default.',
    icon: Server,
  },
  {
    id: 'api-tokens',
    label: 'API tokens',
    description: 'Tokens for scripts and tools that call the Crewfloor API.',
    icon: KeyRound,
  },
  {
    id: 'models',
    label: 'Models',
    description: 'The models you work with, and the prices used for the cost of runs.',
    icon: Boxes,
  },
  {
    id: 'policies',
    label: 'Policies',
    description: 'Workspace-wide rules for agents, tools and data retention.',
    icon: ShieldCheck,
  },
  {
    id: 'notifications',
    label: 'Notifications',
    description: 'How Crewfloor reaches you when you are not looking at it.',
    icon: Bell,
  },
  {
    id: 'doctor',
    label: 'Doctor',
    description: 'Agent settings that cost more tokens than they need, with a fix for each.',
    icon: Stethoscope,
  },
  { id: 'voice', label: 'Voice', description: 'Dictation and spoken replies.', icon: Mic },
  {
    id: 'backup',
    label: 'Backup & restore',
    description: 'Database backups and restoring from one.',
    icon: Archive,
  },
  {
    id: 'members',
    label: 'Members',
    description: 'Who can use this workspace, their roles, and invite links.',
    icon: Users,
    minRole: 'owner',
  },
  {
    id: 'audit',
    label: 'Audit log',
    description: 'Every change a signed-in member made, newest first.',
    icon: ScrollText,
    minRole: 'admin',
  },
  {
    id: 'account',
    label: 'Account',
    description: 'Your password and the browsers signed in to this workspace.',
    icon: CircleUser,
  },
  {
    id: 'storage',
    label: 'Storage & diagnostics',
    description: 'Where data lives, diagnostics, and locking the workspace.',
    icon: HardDrive,
  },
];

export const settingsSection = (id: string) => settingsSections.find((s) => s.id === id);

/** The sections a role may open; role-gated ones stay hidden until the role is known. */
export const visibleSections = (role: Role | undefined) =>
  settingsSections.filter(
    (s) => !s.minRole || (role !== undefined && roleRank(role) >= roleRank(s.minRole)),
  );
