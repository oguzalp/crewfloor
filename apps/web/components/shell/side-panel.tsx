'use client';
import type { ReactNode } from 'react';
import { AgentPanel } from '../agents/agent-panel';
import { noteGroups } from '../notes/note-groups';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import { ActivityFeed } from './activity-feed';
import { ApprovalsList } from './approvals-list';
import { CeoPanel } from './ceo-panel';
import { setPanelOpen } from './lib/shell-prefs';
import { useWorkspace, type PanelTab } from './workspace';

/** Shows a side panel tab; the persistent panel shows it at >=1100px, below that the drawer opens. */
export function useOpenPanelTab() {
  const { setPanelTab, setPanelDrawerOpen } = useWorkspace();
  return (tab: PanelTab) => {
    setPanelTab(tab);
    setPanelOpen(true);
    if (window.matchMedia('(max-width: 1099px)').matches) setPanelDrawerOpen(true);
  };
}

export function useOpenApprovals() {
  const open = useOpenPanelTab();
  return () => open('approvals');
}

/** A tab only some page has, shown before the shared ones. */
export type PanelExtra = { value: PanelTab; label: string; content: ReactNode };

export function SidePanel({ extra = [] }: { extra?: PanelExtra[] }) {
  const { snapshot, panelTab, setPanelTab } = useWorkspace();
  const waiting = snapshot.approvals.length + noteGroups(snapshot.noteSuggestions).length;
  const [first, ...rest] = extra;
  const approvals = { value: 'approvals', label: `Approvals${waiting ? ` (${waiting})` : ''}` };
  // Next to a page's own first tab, so that it is in view in a narrow panel too.
  const tabs = [
    ...(first ? [first, approvals, ...rest] : []),
    { value: 'activity', label: 'Activity' },
    { value: 'agent', label: 'Agent' },
    ...(first ? [] : [approvals]),
    { value: 'ceo', label: 'CEO' },
  ];
  const tab = tabs.some((t) => t.value === panelTab) ? panelTab! : tabs[0].value;
  return (
    <Tabs value={tab} onValueChange={(v) => setPanelTab(v as PanelTab)}>
      <TabsList aria-label="Side panel">
        {tabs.map((t) => (
          <TabsTrigger key={t.value} value={t.value}>
            {t.label}
          </TabsTrigger>
        ))}
      </TabsList>
      {extra.map((x) => (
        <TabsContent key={x.value} value={x.value}>
          {x.content}
        </TabsContent>
      ))}
      <TabsContent value="activity">
        <ActivityFeed />
      </TabsContent>
      <TabsContent value="agent">
        <AgentPanel />
      </TabsContent>
      <TabsContent value="approvals">
        <ApprovalsList />
      </TabsContent>
      <TabsContent value="ceo">
        <CeoPanel />
      </TabsContent>
    </Tabs>
  );
}
