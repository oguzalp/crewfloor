import {
  Bot,
  Building2,
  Calendar,
  Layers3,
  LayoutDashboard,
  MessagesSquare,
  Library,
  Plug,
  Play,
  Settings2,
  Terminal,
  Workflow,
  Wallet,
} from 'lucide-react';

export type Section = {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  group: SectionGroup;
};

export type SectionGroup = 'Work' | 'Team' | 'Capabilities' | 'Admin';
export const sectionGroups: SectionGroup[] = ['Work', 'Team', 'Capabilities', 'Admin'];

// One source for the rail and the command palette.
export const sections: Section[] = [
  { href: '/office', label: 'Office', icon: Building2, group: 'Work' },
  { href: '/chat', label: 'Chat', icon: MessagesSquare, group: 'Work' },
  { href: '/tasks', label: 'Tasks', icon: Layers3, group: 'Work' },
  { href: '/runs', label: 'Runs', icon: Play, group: 'Work' },
  { href: '/agents', label: 'Agents', icon: Bot, group: 'Team' },
  { href: '/workflows', label: 'Workflows', icon: Workflow, group: 'Team' },
  { href: '/calendar', label: 'Calendar', icon: Calendar, group: 'Team' },
  { href: '/skills', label: 'Skills & Plugins', icon: Library, group: 'Capabilities' },
  { href: '/mcp', label: 'Apps (MCP)', icon: Plug, group: 'Capabilities' },
  { href: '/budget', label: 'Budget', icon: Wallet, group: 'Admin' },
  { href: '/sessions', label: 'External sessions', icon: Terminal, group: 'Admin' },
  { href: '/settings', label: 'Settings', icon: Settings2, group: 'Admin' },
];
