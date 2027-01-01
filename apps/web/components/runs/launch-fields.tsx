'use client';
import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { planFirstRuntimes } from '@crewfloor/shared';
import { Field } from '../shell/common';
import type { Snapshot } from '../shell/workspace';
import { SkillChoices } from '../skills/skill-choices';
import { MarkdownEditor } from '../ui/markdown-editor';
import { SelectField } from '../ui/select-field';
import { projectAgents } from '../shell/lib/project-scope';
import { FormProjectField, useProjectChoice } from '../shell/project-field';
import { LaunchModel } from './launch-model';
import { BrowserProblems } from '../agents/browser-status';

/** Launch form fields shared by the Launch and schedule dialogs; read with `launchFromForm`. */
export function LaunchFields({
  data,
  goalProjectId,
  prompt,
  agentId,
  forTask,
}: {
  data: Snapshot;
  /** The project of the task's goal; without one the top bar's project counts. */
  goalProjectId?: string | null;
  prompt?: string;
  agentId?: string;
  forTask?: boolean;
}) {
  // Known from the task's goal or the top bar; a project chosen in this form is checked on launch.
  const agents = projectAgents(data.agents, useProjectChoice(goalProjectId).id);
  // #22: a task run defaults to an agent, so its permissions and connections apply; going
  // without one is an explicit choice.
  const [chosenId, setChosenId] = useState(
    agentId || (forTask ? (agents.find((a) => a.role !== 'ceo') ?? agents[0])?.id || '' : ''),
  );
  const agent = agents.find((a) => a.id === chosenId);
  const [provider, setProvider] = useState<'codex' | 'claude'>('codex');
  return (
    <div>
      {agents.length > 0 && (
        <Field label="Agent">
          <SelectField
            name="agentId"
            value={agent?.id || ''}
            onChange={(e) => setChosenId(e.target.value)}
          >
            <option value="">
              {forTask
                ? 'No agent (custom: provider defaults, your own MCP servers)'
                : 'Custom agent'}
            </option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </SelectField>
        </Field>
      )}
      <FormProjectField
        fixed={goalProjectId}
        hint={goalProjectId ? 'The task’s goal belongs to this project.' : undefined}
      />
      <div className="form-row">
        {!agent && (
          <Field label="Provider">
            <SelectField
              name="provider"
              value={provider}
              onChange={(e) => setProvider(e.target.value as typeof provider)}
            >
              <option value="codex">Codex</option>
              <option value="claude">Claude</option>
            </SelectField>
          </Field>
        )}
        <LaunchModel key={agent?.id ?? provider} agent={agent} provider={provider} />
      </div>
      {agent && <BrowserProblems key={agent.id} agent={agent} />}
      <Field label="What should the agent do?">
        <MarkdownEditor
          name="prompt"
          rows={5}
          required
          defaultValue={prompt}
          placeholder="Describe the task, relevant context, and what success looks like…"
        />
      </Field>
      <Field
        label="Git base ref"
        hint="New worktrees start from this committed ref. Uncommitted changes stay in your original checkout."
      >
        <input name="baseRef" defaultValue="HEAD" />
      </Field>
      <SkillChoices skills={data.skills} />
      {/* #188: only a task you launch yourself; the plan's card needs an agent that can go on. */}
      {forTask && agent && planFirstRuntimes.includes(agent.runtime) && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="planFirst" value="on" className="mt-1 accent-accent" />
          <span>
            Plan first
            <small className="block text-xs text-muted">
              The agent writes a plan and changes no files. It starts when you approve the plan.
            </small>
          </span>
        </label>
      )}
      <div className="form-info">
        <ShieldCheck size={16} /> Guarded permissions · Isolated workspace · No automatic merge
      </div>
    </div>
  );
}
