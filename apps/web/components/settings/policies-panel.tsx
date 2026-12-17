'use client';
import { useState } from 'react';
import {
  emptyCommandRules,
  permissionsFor,
  type CommandRules,
  type PermissionDefaults,
  type Runtime,
  type ToolSearchMode,
} from '@crewfloor/shared';
import { Button } from '../ui/button';
import { PanelHeading, Policy } from '../shell/common';
import { useWorkspace } from '../shell/workspace';
import { CommandRulesFields, PermissionGrid } from '../agents/editor-permissions';
import { runtimes } from '../agents/editor-runtime';
import { SelectField } from '../ui/select-field';

/** New-agent permission defaults per runtime, event retention, parallel runs and fixed policies. */
export function PoliciesPanel() {
  const { snapshot, act, request } = useWorkspace();
  const saved: PermissionDefaults = snapshot.settings.permissionDefaults ?? {};
  const days = snapshot.settings.retention?.days || 30;
  const maxRuns = snapshot.settings.concurrency?.maxRuns || 2;
  const holdLabels: string[] = snapshot.settings.batchHoldLabels ?? [];
  const toolSearch: ToolSearchMode = snapshot.settings.agents?.toolSearch ?? 'auto';
  const [runtime, setRuntime] = useState<Runtime>('claude');
  // Edits per runtime; switching back keeps unsaved changes.
  const [draft, setDraft] = useState<PermissionDefaults>({});
  const value = draft[runtime] ?? permissionsFor(runtime, saved);
  const save = (next: PermissionDefaults, message: string) =>
    act(async () => {
      await request('/settings/permission-defaults', next, 'PUT');
      setDraft(({ [runtime]: _, ...rest }) => rest);
    }, message);
  const { [runtime]: _, ...withoutRuntime } = saved;
  const savedRules: CommandRules = snapshot.settings.commandRuleDefaults ?? emptyCommandRules;
  const [rules, setRules] = useState<CommandRules | null>(null);
  const saveRules = (next: CommandRules, message: string) =>
    act(async () => {
      await request('/settings/command-rule-defaults', next, 'PUT');
      setRules(null);
    }, message);
  return (
    <section className="panel">
      <PanelHeading title="Policies" />
      <div className="policy-list">
        <label className="field">
          <span>Default permissions for new agents</span>
          <SelectField value={runtime} onChange={(e) => setRuntime(e.target.value as Runtime)}>
            {(Object.keys(runtimes) as Runtime[]).map((r) => (
              <option key={r} value={r}>
                {runtimes[r].label}
              </option>
            ))}
          </SelectField>
        </label>
        <PermissionGrid
          name="default-permission"
          value={value}
          onChange={(next) => setDraft((d) => ({ ...d, [runtime]: next }))}
        />
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void save({ ...saved, [runtime]: value }, 'Defaults saved')}
          >
            Save defaults
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void save(withoutRuntime, 'Built-in defaults restored')}
          >
            Reset to built-in
          </Button>
        </div>
        <p className="subtle">Existing agents keep their own permissions.</p>
        <div className="field">
          <span>Default command rules for new agents with a shell (Claude, Codex, ACP)</span>
        </div>
        <CommandRulesFields
          key={JSON.stringify(savedRules)}
          value={rules ?? savedRules}
          bash="ask"
          onChange={setRules}
        />
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void saveRules(rules ?? savedRules, 'Command rules saved')}
          >
            Save command rules
          </Button>
        </div>
        <Policy name="Event retention" value={`${days} days`} />
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            const value = Number(new FormData(e.currentTarget).get('days'));
            void act(() => request('/settings/retention', { days: value }), 'Retention updated');
          }}
        >
          <input
            aria-label="Retention days"
            name="days"
            type="number"
            min="7"
            max="3650"
            defaultValue={days}
          />
          <Button variant="outline" size="sm">
            Save retention
          </Button>
        </form>
        <Policy
          name="Batch hold labels"
          value={holdLabels.length ? holdLabels.join(', ') : 'None: batches skip no label'}
        />
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            const labels = String(new FormData(e.currentTarget).get('holdLabels') ?? '')
              .split(',')
              .map((x) => x.trim())
              .filter(Boolean);
            void act(
              () => request('/settings/batch-hold-labels', { labels }, 'PUT'),
              'Hold labels updated',
            );
          }}
        >
          <input
            aria-label="Batch hold labels"
            name="holdLabels"
            maxLength={500}
            placeholder="e.g. on-hold, wontfix"
            defaultValue={holdLabels.join(', ')}
          />
          <Button variant="outline" size="sm">
            Save hold labels
          </Button>
        </form>
        <Policy name="Coding isolation" value="Git worktree per run" />
        <Policy name="Parallel runs" value={`${maxRuns} at once, across all agents`} />
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            const value = Number(new FormData(e.currentTarget).get('maxRuns'));
            void act(
              () => request('/settings/concurrency', { maxRuns: value }, 'PUT'),
              'Parallel runs updated',
            );
          }}
        >
          <input
            aria-label="Parallel runs"
            name="maxRuns"
            type="number"
            min="1"
            max="16"
            defaultValue={maxRuns}
          />
          <Button variant="outline" size="sm">
            Save parallel runs
          </Button>
        </form>
        <label className="field">
          <span>MCP tool search (Claude agents with MCP access)</span>
          <SelectField
            value={toolSearch}
            onChange={(e) =>
              void act(
                () => request('/settings/agents', { toolSearch: e.target.value }, 'PUT'),
                'Tool search updated',
              )
            }
          >
            <option value="auto">Auto: load tool schemas on demand when they are many</option>
            <option value="on">On: always load tool schemas on demand</option>
            <option value="off">Off: load every tool schema up front</option>
          </SelectField>
        </label>
        <Policy name="Permissions" value="Guarded · approval inbox" />
        <Policy name="Non-Git projects" value="One writing run per folder" />
        <Policy name="Network exposure" value="Localhost only" />
        <Policy
          name="Automatic merges"
          value="Per project, from F2: automatic after a passing review by default"
        />
      </div>
    </section>
  );
}
