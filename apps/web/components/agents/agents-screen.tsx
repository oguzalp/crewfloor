'use client';
import { useCallback, useState } from 'react';
import { Building2, Download, GitBranch, Plus, Upload, UserPlus, Users } from 'lucide-react';
import { Button } from '../ui/button';
import { PageHeader } from '../ui/page-header';
import { Empty, PanelHeading, SearchBox, matching } from '../shell/common';
import { setShellPref, useShellPrefs, type ShellPrefs } from '../shell/lib/shell-prefs';
import { useWorkspace } from '../shell/workspace';
import { SessionNode } from '../sessions/session-node';
import { OrgChart } from './org-chart';
import { OrgTree } from './org-tree';
import { HireDialog } from './hire-dialog';
import { DepartmentsDialog } from './departments-dialog';
import { ExportTeamDialog } from '../teams/export-team-dialog';
import { ImportTeamDialog } from '../teams/import-team-dialog';

const orgViews: [ShellPrefs['orgView'], string][] = [
  ['tree', 'Reporting lines'],
  ['departments', 'Departments'],
];

// Org chart (reporting-line tree or department columns; a card opens the agent panel), then managed sessions.
export function AgentsScreen() {
  const { snapshot, now, selectAgent, setAgentEditor } = useWorkspace();
  const [query, setQuery] = useState('');
  const [showRetired, setShowRetired] = useState(false);
  const [hiring, setHiring] = useState(false);
  const [managing, setManaging] = useState(false);
  const [team, setTeam] = useState<'export' | 'import' | null>(null);
  const view = useShellPrefs().orgView;
  const open = useCallback((agent: Record<string, any>) => selectAgent(agent.id), [selectAgent]);
  const visibleAgents = snapshot.agents.filter((a) => showRetired || !a.archivedAt);
  const shownAgents = matching(visibleAgents, query);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const managed = snapshot.sessions.filter((s) => s.managed);
  const roots = matching(managed, query).filter(
    (s) => !s.parentId || !snapshot.sessions.some((p) => p.id === s.parentId),
  );

  return (
    <div className="flex flex-col gap-4 p-6">
      <PageHeader
        title="Agents"
        actions={
          <>
            <Button variant="outline" onClick={() => setTeam('import')}>
              <Upload size={15} /> Import team
            </Button>
            <Button variant="outline" onClick={() => setTeam('export')}>
              <Download size={15} /> Export team
            </Button>
            <Button variant="outline" onClick={() => setManaging(true)}>
              <Building2 size={15} /> Manage departments
            </Button>
            <Button variant="outline" onClick={() => setHiring(true)}>
              <UserPlus size={15} /> Hire from a template
            </Button>
            <Button onClick={() => setAgentEditor({ agent: null })}>
              <Plus size={15} /> New agent
            </Button>
          </>
        }
      />
      {hiring && <HireDialog onClose={() => setHiring(false)} />}
      {team === 'export' && <ExportTeamDialog onClose={() => setTeam(null)} />}
      {team === 'import' && <ImportTeamDialog onClose={() => setTeam(null)} />}
      {managing && <DepartmentsDialog onClose={() => setManaging(false)} />}
      <div className="flex flex-wrap items-center gap-x-4">
        <SearchBox
          value={query}
          onChange={setQuery}
          placeholder="Search agents, prompts, or providers…"
        />
        <label className="flex shrink-0 items-center gap-2 text-sm whitespace-nowrap">
          <input
            type="checkbox"
            className="size-3.5 accent-accent"
            checked={showRetired}
            onChange={(e) => setShowRetired(e.target.checked)}
          />
          Show retired
        </label>
      </div>
      <section className="panel">
        <PanelHeading
          title="Org chart"
          count={visibleAgents.length}
          right={
            <div role="group" aria-label="Org chart view" className="flex gap-1">
              {orgViews.map(([key, name]) => (
                <Button
                  key={key}
                  size="sm"
                  variant={view === key ? undefined : 'outline'}
                  aria-pressed={view === key}
                  onClick={() => setShellPref({ orgView: key })}
                >
                  {name}
                </Button>
              ))}
            </div>
          }
        />
        {!visibleAgents.length ? (
          <Empty
            icon={Users}
            title="No agents yet"
            description="Create an agent from a template; it joins its department's column."
          />
        ) : !shownAgents.length ? (
          <Empty icon={Users} title="No agents match" description="Try another search." />
        ) : view === 'tree' ? (
          <OrgTree agents={shownAgents} departments={snapshot.departments} onOpen={open} />
        ) : (
          <OrgChart
            agents={shownAgents}
            allAgents={snapshot.agents}
            departments={snapshot.departments}
            onOpen={open}
          />
        )}
      </section>
      <section className="panel">
        <PanelHeading
          title="Managed sessions & subagents"
          count={managed.length}
          right={<span className="subtle">External sessions are observation-only</span>}
        />
        {managed.length ? (
          <div className="session-list">
            {roots.map((session) => (
              <SessionNode
                key={session.id}
                session={session}
                now={now}
                sessions={snapshot.sessions}
                depth={0}
                expanded={expanded}
                toggle={toggle}
              />
            ))}
          </div>
        ) : (
          <Empty
            icon={GitBranch}
            title="No sessions observed yet"
            description="Connect project observation in Settings. History is never presented as verified live activity."
          />
        )}
      </section>
    </div>
  );
}
