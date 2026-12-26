'use client';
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

export function SidePanel() {
  const { snapshot, panelTab, setPanelTab } = useWorkspace();
  const waiting = snapshot.approvals.length + noteGroups(snapshot.noteSuggestions).length;
  return (
    <Tabs value={panelTab} onValueChange={(v) => setPanelTab(v as PanelTab)}>
      <TabsList aria-label="Side panel">
        <TabsTrigger value="activity">Activity</TabsTrigger>
        <TabsTrigger value="agent">Agent</TabsTrigger>
        <TabsTrigger value="approvals">Approvals{waiting ? ` (${waiting})` : ''}</TabsTrigger>
        <TabsTrigger value="ceo">CEO</TabsTrigger>
      </TabsList>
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
