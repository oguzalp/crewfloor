import Link from 'next/link';
import { useWorkspace } from '../shell/workspace';
import { skillOn, toggleSkill } from './agent-form';
import { projectSkills } from './project-skills';
import { ContextCost } from './context-cost';
import { Tick } from '../teams/team-text';
import { Chips, EditorField, Section, type SectionProps } from './editor-field';
import { MarkdownEditor } from '../ui/markdown-editor';
import { SelectField } from '../ui/select-field';

export function InstructionsSection({ form, set, errors }: SectionProps) {
  return (
    <Section id="agent-instructions" title="Instructions">
      <EditorField
        label="Instructions"
        error={errors.instructions}
        hint="The project's CLAUDE.md / AGENTS.md is added on top."
      >
        <MarkdownEditor
          rows={16}
          value={form.instructions}
          onChange={(e) => set({ instructions: e.target.value })}
        />
      </EditorField>
      <Tick checked={form.suggestNotes} onChange={(suggestNotes) => set({ suggestNotes })}>
        Suggest notes: while it works, the agent may suggest short notes for its next tasks. You
        decide which ones it keeps.
      </Tick>
    </Section>
  );
}

export function SkillsMcpSection({
  form,
  set,
  errors,
  agentId,
}: SectionProps & { agentId: string | null }) {
  const { snapshot } = useWorkspace();
  const skills = snapshot.skills as { id: string; slug: string; global: boolean }[];
  const granted = form.mcpGrants.map((g) => g.serverId);
  const toggleServer = (serverId: string) =>
    set({
      mcpGrants: granted.includes(serverId)
        ? form.mcpGrants.filter((g) => g.serverId !== serverId)
        : [...form.mcpGrants, { serverId, tools: null }],
    });
  return (
    <Section id="agent-skills" title="Skills and MCP">
      <ContextCost agentId={agentId} />
      <span className="text-label font-medium">Skills</span>
      {snapshot.skills.length ? (
        <Chips
          label="Skills"
          options={skills.map((s) => ({
            value: s.id,
            label: s.global ? `${s.slug} · all agents` : s.slug,
          }))}
          chosen={skills.filter((s) => skillOn(s, form)).map((s) => s.id)}
          onToggle={(id) =>
            set(
              toggleSkill(
                skills.find((s) => s.id === id)!,
                form,
              ),
            )
          }
        />
      ) : (
        <p className="mb-3 text-sm text-faint">No library skills yet.</p>
      )}
      {(errors.skillIds || errors.disabledSkillIds) && (
        <small className="error-text">{errors.skillIds || errors.disabledSkillIds}</small>
      )}
      <SkillPins form={form} set={set} errors={errors} />
      {projectSkills(snapshot.settings, snapshot.projects).map(({ project, slugs }) => (
        <p key={project} className="text-xs text-muted" aria-label={`Skills from ${project}`}>
          <strong>From the project {project}:</strong> {slugs.join(', ')}. Runs there load them on
          their own; a library skill of the same name gives way to the project&apos;s copy.
        </p>
      ))}
      <span className="text-label font-medium">MCP access</span>
      {snapshot.mcpServers.length ? (
        <Chips
          label="MCP access"
          options={snapshot.mcpServers.map((m) => ({ value: m.id, label: m.name }))}
          chosen={granted}
          onToggle={toggleServer}
        />
      ) : (
        <p className="mb-3 text-sm text-faint">
          No MCP servers yet — add one on the <Link href="/mcp">MCP screen</Link>.
        </p>
      )}
      {errors.mcpGrants && <small className="error-text">{errors.mcpGrants}</small>}
    </Section>
  );
}

/** One revision select per chosen skill; revisions are contiguous 1..current, so no fetch. */
function SkillPins({ form, set, errors }: SectionProps) {
  const { snapshot } = useWorkspace();
  const chosen = snapshot.skills.filter((s) => form.skillIds.includes(s.id));
  const pin = (id: string, value: string) => {
    const { [id]: _dropped, ...rest } = form.skillPins;
    set({ skillPins: value ? { ...rest, [id]: Number(value) } : rest });
  };
  return (
    <>
      {chosen.map((s) => (
        <label key={s.id} className="mb-2 flex items-center justify-between gap-3 text-sm">
          <span className="font-mono">{s.slug}</span>
          <SelectField
            aria-label={`Revision of ${s.slug}`}
            value={form.skillPins[s.id] ?? ''}
            onChange={(e) => pin(s.id, e.target.value)}
          >
            <option value="">Latest (v{s.revision})</option>
            {Array.from({ length: s.revision }, (_, i) => (
              <option key={i + 1} value={i + 1}>
                v{i + 1}
              </option>
            ))}
          </SelectField>
        </label>
      ))}
      {errors.skillPins && <small className="error-text">{errors.skillPins}</small>}
    </>
  );
}
