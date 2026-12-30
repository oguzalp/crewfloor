import { agentTemplates, type AgentTemplateKey } from '@crewfloor/shared';
import { useWorkspace } from '../shell/workspace';
import { Chips, EditorField, Section, toggled, type SectionProps } from './editor-field';
import { SelectField } from '../ui/select-field';

const voices = ['calm', 'energetic', 'formal', 'silent'];
const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

export function IdentitySection({
  form,
  set,
  errors,
  selfId,
  retired,
  template,
}: SectionProps & {
  selfId: string | null;
  retired: boolean;
  /** New agents only. */
  template?: {
    key: AgentTemplateKey;
    missing: { skills: number; mcp: number };
    choose: (k: AgentTemplateKey) => void;
  };
}) {
  const { snapshot } = useWorkspace();
  const managers = snapshot.agents.filter((a) => !a.archivedAt && a.id !== selfId);
  // An archived project the agent already names stays visible, so it can be taken off.
  const projects = [
    ...snapshot.projects,
    ...snapshot.archivedProjects.filter((p) => form.projectIds.includes(p.id)),
  ];
  return (
    <Section id="agent-identity" title="Identity">
      {template && (
        <EditorField label="Template" hint={missingHint(template.missing)}>
          <SelectField
            value={template.key}
            onChange={(e) => template.choose(e.target.value as AgentTemplateKey)}
          >
            {Object.entries(agentTemplates).map(([key, t]) => (
              <option key={key} value={key}>
                {t.label}
              </option>
            ))}
          </SelectField>
        </EditorField>
      )}
      <div className="form-row">
        <EditorField label="Name" error={errors.name} hint="Unique, up to 16 characters">
          <input value={form.name} required onChange={(e) => set({ name: e.target.value })} />
        </EditorField>
        <EditorField label="Role" error={errors.role}>
          <input value={form.role} required onChange={(e) => set({ role: e.target.value })} />
        </EditorField>
      </div>
      <div className="form-row">
        <EditorField label="Department" error={errors.departmentId}>
          <SelectField
            value={form.departmentId ?? ''}
            onChange={(e) => set({ departmentId: e.target.value || null })}
          >
            <option value="">No department</option>
            {snapshot.departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </SelectField>
        </EditorField>
        <EditorField label="Reports to" error={errors.reportsTo}>
          <SelectField
            value={form.reportsTo ?? ''}
            onChange={(e) => set({ reportsTo: e.target.value || null })}
          >
            <option value="">You</option>
            {managers.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </SelectField>
        </EditorField>
      </div>
      <span className="text-label font-medium">Projects</span>
      <p className="text-xs text-muted">
        {form.projectIds.length
          ? 'Works only in the chosen projects. Elsewhere it cannot be picked or run.'
          : 'Works in all projects. Choose some to limit it to them.'}
      </p>
      {projects.length > 0 && (
        <Chips
          label="Projects"
          options={projects.map((p) => ({
            value: p.id,
            label: p.archivedAt ? `${p.name} (archived)` : p.name,
          }))}
          chosen={form.projectIds}
          onToggle={(id) => set({ projectIds: toggled(form.projectIds, id) })}
        />
      )}
      {errors.projectIds && <small className="error-text">{errors.projectIds}</small>}
      <div className="form-row">
        <EditorField label="Voice" error={errors.voice}>
          <SelectField
            value={form.voice ?? ''}
            onChange={(e) => set({ voice: e.target.value || null })}
          >
            <option value="">Not set</option>
            {voices.map((v) => (
              <option key={v} value={v}>
                {capital(v)}
              </option>
            ))}
          </SelectField>
        </EditorField>
        <EditorField label="Status">
          <input value={retired ? 'Retired' : 'Active'} readOnly />
        </EditorField>
      </div>
    </Section>
  );
}

function missingHint({ skills, mcp }: { skills: number; mcp: number }) {
  const parts = [
    skills && `${skills} suggested skills not installed (optional)`,
    mcp && `${mcp} template MCP servers not in the registry`,
  ].filter(Boolean);
  return parts.length ? parts.join('; ') : undefined;
}
