'use client';
import { useState } from 'react';
import { Button } from '../../components/ui/button';
import { Badge } from '../../components/ui/badge';
import { Dialog } from '../../components/ui/dialog';
import { Drawer } from '../../components/ui/drawer';
import { Toast } from '../../components/ui/toast';
import { PageHeader } from '../../components/ui/page-header';
import { EmptyState } from '../../components/ui/empty-state';
import { Skeleton } from '../../components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../../components/ui/tabs';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '../../components/ui/select';
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipProvider,
} from '../../components/ui/tooltip';

const BADGE_VARIANTS = ['working', 'tool', 'waiting', 'stopped', 'done', 'idle', 'paused'] as const;

export function ComponentGallery({ idPrefix }: { idPrefix: string }) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Portals render here instead of document.body, so popovers and overlays
  // pick up this panel's theme rather than the page's.
  const [container, setContainer] = useState<HTMLDivElement | null>(null);

  return (
    <div className="design-section-grid" ref={setContainer}>
      <section>
        <h3>Button</h3>
        <div className="design-row">
          <Button>Default</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Destructive</Button>
          <Button size="sm">Small</Button>
        </div>
      </section>
      <section>
        <h3>Input</h3>
        <input
          placeholder="Give the CEO a task…"
          aria-label={`Give the CEO a task (${idPrefix} theme)`}
        />
      </section>
      <section>
        <h3>Select</h3>
        <Select defaultValue="ceo">
          <SelectTrigger aria-label={`Department (${idPrefix} theme)`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent container={container}>
            <SelectItem value="ceo">CEO</SelectItem>
            <SelectItem value="engineering">Engineering</SelectItem>
            <SelectItem value="qa">QA</SelectItem>
          </SelectContent>
        </Select>
      </section>
      <section>
        <h3>Tabs</h3>
        <Tabs defaultValue="activity">
          <TabsList>
            <TabsTrigger value="activity">Activity</TabsTrigger>
            <TabsTrigger value="agent">Agent</TabsTrigger>
            <TabsTrigger value="approvals">Approvals</TabsTrigger>
          </TabsList>
          <TabsContent value="activity">Newest first, avatar, one-line event.</TabsContent>
          <TabsContent value="agent">Click an agent in the office…</TabsContent>
          <TabsContent value="approvals">One card per pending decision.</TabsContent>
        </Tabs>
      </section>
      <section>
        <h3>Badge</h3>
        <div className="design-row">
          {BADGE_VARIANTS.map((v) => (
            <Badge key={v} variant={v}>
              {v}
            </Badge>
          ))}
        </div>
      </section>
      <section>
        <h3>Tooltip</h3>
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="outline">Hover me</Button>
            </TooltipTrigger>
            <TooltipContent container={container}>Office</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </section>
      <section>
        <h3>PageHeader</h3>
        <PageHeader
          title="Tasks"
          description="Everything your agents are working on."
          actions={<Button>New task</Button>}
        />
      </section>
      <section>
        <h3>EmptyState</h3>
        <EmptyState
          title="No runs yet."
          description="Start a task to see it here."
          className="py-6"
        />
      </section>
      <section>
        <h3>Skeleton</h3>
        <Skeleton label={`Loading example (${idPrefix} theme)`} className="h-8" />
      </section>
      <section>
        <h3>Toast</h3>
        <Toast>Skill saved as v2.</Toast>
      </section>
      <section>
        <h3>Dialog</h3>
        <Button variant="outline" onClick={() => setDialogOpen(true)}>
          Open dialog
        </Button>
        <Dialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          title="New task"
          description="Configure and save your changes."
          container={container}
        >
          <div className="dialog-form">
            <input placeholder="Task title" aria-label={`Task title (${idPrefix} theme)`} />
          </div>
        </Dialog>
      </section>
      <section>
        <h3>Drawer</h3>
        <Button variant="outline" onClick={() => setDrawerOpen(true)}>
          Open drawer
        </Button>
        <Drawer
          open={drawerOpen}
          onOpenChange={setDrawerOpen}
          title="Agent editor"
          description="Identity, runtime and model, instructions, permissions, skills and MCP, subagents, budget."
          container={container}
        >
          <div className="dialog-form">
            <input placeholder="Agent name" aria-label={`Agent name (${idPrefix} theme)`} />
          </div>
        </Drawer>
      </section>
    </div>
  );
}
