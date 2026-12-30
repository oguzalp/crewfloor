'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { BookmarkPlus, MessagesSquare, Pencil, Play, Users } from 'lucide-react';
import { heldBy, terminal, type Runtime } from '@crewfloor/shared';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Empty } from '../shell/common';
import { readKillSwitch } from '../shell/lib/kill-switch';
import { findProject } from '../shell/lib/snapshot';
import { useWorkspace } from '../shell/workspace';
import { berlinMonthStart } from '../budget/budget-math';
import { useMonthUsage } from '../budget/use-month-usage';
import { agentState, runsSince, worksOn } from './agent-panel-data';
import {
  Chips,
  KeyValues,
  MonthlyBudget,
  PanelSection,
  RecentRuns,
  Subagents,
} from './agent-panel-sections';
import { useRuntimeLabel } from './editor-runtime';
import { KillSwitchControls } from './kill-switch-controls';
import { AgentNotes } from '../notes/agent-notes';
import { AgentQuality } from '../metrics/agent-quality';
import { departmentColor } from '../shell/lib/format';
import { Avatar } from './org-chart';
import { SaveTemplateDialog } from './save-template-dialog';
import type { AgentRow } from './agent-editor';

type Row = Record<string, any>;
const runtimeTag: Partial<Record<Runtime, 'tool' | 'done'>> = { claude: 'tool', codex: 'done' };

/** DESIGN#agent-panel: the Agent tab of the side panel for the selected agent. */
export function AgentPanel() {
  const { snapshot, selectedAgentId } = useWorkspace();
  const agent = snapshot.agents.find((a) => a.id === selectedAgentId);
  if (!agent)
    return (
      <Empty
        icon={Users}
        title="No agent selected"
        description="Click an agent in the office or on the Agents screen to see its work, budget and settings."
      />
    );
  return <AgentDetails agent={agent as AgentRow} />;
}

function AgentDetails({ agent }: { agent: Row }) {
  const { snapshot, openLaunch, setAgentEditor, act, request } = useWorkspace();
  const runtimeLabel = useRuntimeLabel();
  const router = useRouter();
  // The agent's latest open conversation, or a new chat with it.
  const chat = () =>
    void act(async () => {
      const [latest] = await request(`/conversations?agentId=${agent.id}`);
      router.push(latest ? `/chat/${latest.id}` : `/chat?agent=${agent.id}`);
    });
  const usage = useMonthUsage('agent');
  const [saving, setSaving] = useState(false);
  const group = usage.report?.groups.find((g) => g.key === agent.id);
  const find = (rows: Row[], id: string | null) => rows.find((r) => r.id === id);
  const department = find(snapshot.departments, agent.departmentId);
  const colour = departmentColor(department?.name ?? 'shared');
  const runs = snapshot.runs.filter((r) => r.agentId === agent.id);
  const paused = !!heldBy(readKillSwitch(snapshot.settings), {
    agentId: agent.id,
    departmentId: agent.departmentId,
  });
  const active = runs.find((r) => !terminal(r.status));
  const state = agentState(active, paused);
  const skills = snapshot.skills.filter((s) => agent.skillIds.includes(s.id)).map((s) => s.slug);
  const servers = agent.mcpGrants.map(
    (g: Row) => find(snapshot.mcpServers, g.serverId)?.name ?? 'Removed server',
  );
  const tokens = group ? (group.inputTokens + group.outputTokens).toLocaleString() : '0';

  return (
    <div className="flex flex-col gap-4 p-4" aria-label={`Agent ${agent.name}`} role="region">
      <header className="flex items-center gap-3">
        <Avatar name={agent.name} color={colour} />
        <div className="min-w-0">
          <h3 className="truncate text-md font-medium">{agent.name}</h3>
          <p className="truncate text-xs text-muted">
            {agent.role} · {department?.name ?? 'No department'}
          </p>
        </div>
      </header>
      <div className="flex flex-wrap gap-1">
        <Badge variant={runtimeTag[agent.runtime as Runtime]}>{runtimeLabel(agent)}</Badge>
        <Badge>{agent.model || 'default model'}</Badge>
        <Badge variant={state.variant}>{state.text}</Badge>
        {agent.archivedAt && <Badge>Retired</Badge>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => openLaunch({ agentId: agent.id })}>
          <Play size={14} /> Give a task
        </Button>
        {!agent.archivedAt && (
          <Button size="sm" variant="outline" onClick={chat}>
            <MessagesSquare size={14} /> Chat
          </Button>
        )}
        {agent.archivedAt && (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void act(
                () => request(`/agents/${agent.id}/restore`, {}),
                `${agent.name} is back on the team`,
              )
            }
          >
            Restore
          </Button>
        )}
        <KillSwitchControls scope="agent" id={agent.id} name={agent.name} />
        <Button size="sm" variant="outline" onClick={() => setAgentEditor({ agent })}>
          <Pencil size={14} /> Edit
        </Button>
        <Button size="sm" variant="outline" onClick={() => setSaving(true)}>
          <BookmarkPlus size={14} /> Save as template
        </Button>
      </div>
      {saving && <SaveTemplateDialog agent={agent as AgentRow} onClose={() => setSaving(false)} />}
      <KeyValues
        rows={[
          ['Now', active?.prompt ?? 'Idle'],
          ['Works on', worksOn(runs, snapshot.tasks, snapshot.goals) || 'No goal'],
          [
            'Projects',
            (agent.projectIds ?? [])
              .map((id: string) => findProject(snapshot, id)?.name ?? 'Unknown project')
              .join(', ') || 'All projects',
          ],
          ['Connection', find(snapshot.connections, agent.connectionId)?.name ?? 'Runtime default'],
          ['Reports to', find(snapshot.agents, agent.reportsTo)?.name ?? 'You'],
          // shortcut: counts the latest 200 runs `/state` carries; use the usage report's run count if that ever undercounts.
          ['Runs this month', runsSince(runs, berlinMonthStart(new Date()))],
          ['Tokens', tokens],
        ]}
      />
      <PanelSection title="Monthly budget">
        {usage.error ? (
          <p className="error-text">{usage.error}</p>
        ) : (
          <MonthlyBudget
            agent={agent as AgentRow}
            spentUsd={usage.report ? (group?.costUsd ?? 0) : null}
          />
        )}
      </PanelSection>
      <PanelSection title="Quality · last 30 days">
        <AgentQuality agentId={agent.id} />
      </PanelSection>
      <PanelSection title="Recent runs">
        <RecentRuns runs={runs.slice(0, 5)} />
      </PanelSection>
      <PanelSection title="Notes">
        <AgentNotes key={agent.id} agent={agent} />
      </PanelSection>
      <PanelSection title="Skills">
        <Chips items={skills} />
      </PanelSection>
      <PanelSection title="MCP access">
        <Chips items={servers} variant="tool" />
      </PanelSection>
      <PanelSection title="Subagents">
        <Subagents subagents={agent.subagents} />
      </PanelSection>
    </div>
  );
}
