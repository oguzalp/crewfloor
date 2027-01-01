'use client';
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { AgentInput, AgentTemplateKey } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Drawer } from '../ui/drawer';
import { useWorkspace } from '../shell/workspace';
import {
  agentToForm,
  changedFields,
  fromForm,
  issuesByField,
  templateForm,
  type AgentForm,
  type FormContext,
} from './agent-form';
import { IdentitySection } from './editor-identity';
import { RuntimeSection } from './editor-runtime';
import { InstructionsSection, SkillsMcpSection } from './editor-capabilities';
import { PluginsSection } from './editor-plugins';
import { BrowserSection } from './editor-browser';
import { PermissionsSection } from './editor-permissions';
import { BudgetSection, SubagentsSection } from './editor-subagents';
import { KillSwitchControls } from './kill-switch-controls';
import { EditorHealth } from './editor-health';

export type AgentRow = AgentInput & { id: string; archivedAt: string | null };
const sections = [
  ['agent-identity', 'Identity'],
  ['agent-runtime', 'Runtime and model'],
  ['agent-instructions', 'Instructions'],
  ['agent-browser', 'Browser'],
  ['agent-permissions', 'Permissions'],
  ['agent-skills', 'Skills and MCP'],
  ['agent-plugins', 'Plugins'],
  ['agent-subagents', 'Subagents'],
  ['agent-budget', 'Budget'],
];

/** DESIGN#agent-editor: creates (from a template) or edits one agent; `agent: null` is new. */
export function AgentEditor({ agent, onClose }: { agent: AgentRow | null; onClose: () => void }) {
  const { snapshot, request, refresh } = useWorkspace();
  const ctx = {
    departments: snapshot.departments,
    skills: snapshot.skills,
    connections: snapshot.connections,
    mcpServers: snapshot.mcpServers,
    permissionDefaults: snapshot.settings.permissionDefaults,
    commandRuleDefaults: snapshot.settings.commandRuleDefaults,
  } as FormContext;
  const [initial] = useState(() =>
    agent
      ? { form: agentToForm(agent), missingSkills: 0, missingMcp: 0 }
      : templateForm('developer', '', ctx),
  );
  const [form, setForm] = useState<AgentForm>(initial.form);
  const [template, setTemplate] = useState<AgentTemplateKey>('developer');
  const [missing, setMissing] = useState({
    skills: initial.missingSkills,
    mcp: initial.missingMcp,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const retired = !!agent?.archivedAt;
  const set = (patch: Partial<AgentForm>) => setForm((f) => ({ ...f, ...patch }));
  const props = { form, set, errors };

  const chooseTemplate = (key: AgentTemplateKey) => {
    const next = templateForm(key, form.name, ctx);
    setTemplate(key);
    setForm(next.form);
    setMissing({ skills: next.missingSkills, mcp: next.missingMcp });
  };
  const run = async (call: () => Promise<unknown>) => {
    setSaving(true);
    setErrors({});
    try {
      await call();
      await refresh();
      onClose();
    } catch (e: any) {
      setErrors(e.issues?.length ? issuesByField(e.issues) : { '': e.message });
    } finally {
      setSaving(false);
    }
  };
  const save = () =>
    run(() =>
      agent
        ? request(`/agents/${agent.id}`, changedFields(form, initial.form), 'PATCH')
        : request('/agents', fromForm(form)),
    );
  const retire = () => {
    if (agent && confirm(`Retire ${agent.name}? Its runs keep showing it.`))
      void run(() => request(`/agents/${agent.id}`, undefined, 'DELETE'));
  };

  return (
    <Drawer
      open
      onOpenChange={(open) => !open && onClose()}
      title={agent ? agent.name : 'New agent'}
      size="lg"
      resizeKey="agent-editor"
      description={retired ? 'Retired agents are read-only.' : undefined}
    >
      <nav aria-label="Editor sections" className="flex flex-wrap gap-3 px-6 pt-4 text-sm">
        {sections.map(([id, title]) => (
          <a key={id} href={`#${id}`} className="text-muted hover:text-text">
            {title}
          </a>
        ))}
      </nav>
      {agent && !retired && <EditorHealth agentId={agent.id} onOpen={onClose} />}
      <form
        className="dialog-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {errors[''] && (
          <div className="alert error" role="alert">
            {errors['']}
          </div>
        )}
        <fieldset
          disabled={retired || saving}
          className="m-0 flex min-w-0 flex-col gap-5 border-0 p-0"
        >
          <IdentitySection
            {...props}
            selfId={agent?.id ?? null}
            retired={retired}
            template={agent ? undefined : { key: template, missing, choose: chooseTemplate }}
          />
          <RuntimeSection {...props} />
          <InstructionsSection {...props} />
          <BrowserSection {...props} />
          <PermissionsSection {...props} />
          <SkillsMcpSection {...props} agentId={agent?.id ?? null} />
          <PluginsSection {...props} />
          <SubagentsSection {...props} />
          <BudgetSection {...props} />
        </fieldset>
        <div className="dialog-actions">
          {agent && !retired && (
            <span className="mr-auto flex items-center gap-2">
              <Button type="button" variant="destructive" disabled={saving} onClick={retire}>
                Retire agent
              </Button>
              <KillSwitchControls scope="agent" id={agent.id} name={agent.name} />
            </span>
          )}
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {!retired && (
            <Button disabled={saving}>
              {saving ? <Loader2 size={15} className="spin" /> : agent ? 'Save' : 'Create agent'}
            </Button>
          )}
        </div>
      </form>
    </Drawer>
  );
}
