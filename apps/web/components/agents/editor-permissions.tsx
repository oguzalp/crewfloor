import type { Permissions } from '@crewfloor/shared';
import { permissionLabels } from '../shell/lib/format';
import { Section, type SectionProps } from './editor-field';

const rows: [keyof Permissions, string][] = [
  ['read', 'Project folder'],
  ['write', 'Only inside its own worktree'],
  ['bash', 'pnpm, git, test commands'],
  ['push', 'Pushing to main is always blocked'],
  ['merge', 'Follows the project policy'],
  ['external', 'Email, posts, payments, deletion'],
];
const levels = [
  ['allow', 'Allow', 'text-status-done'],
  ['ask', 'Ask', 'text-status-waiting'],
  ['deny', 'Block', 'text-status-stopped'],
] as const;

/** The allow/ask/block radio grid shared by the agent editor and Settings → Policies. */
export function PermissionGrid({
  value,
  onChange,
  name,
}: {
  value: Permissions;
  onChange: (next: Permissions) => void;
  /** Radio group prefix, unique per grid on a page. */
  name: string;
}) {
  return rows.map(([key, note]) => (
    <fieldset key={key} className="mb-2 flex items-center justify-between gap-3 border-0 p-0">
      <legend className="sr-only">{permissionLabels[key]}</legend>
      <div>
        <div className="text-sm">{permissionLabels[key]}</div>
        <small className="text-xs text-faint">{note}</small>
      </div>
      <div className="flex gap-1">
        {levels.map(([level, label, tone]) => (
          <label
            key={level}
            className={`relative cursor-pointer rounded-control border border-line px-2 py-1 text-sm has-checked:border-current has-focus-visible:outline-2 ${tone}`}
          >
            <input
              type="radio"
              className="sr-only"
              name={`${name}-${key}`}
              checked={value[key] === level}
              onChange={() => onChange({ ...value, [key]: level })}
            />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  ));
}

export function PermissionsSection({ form, set, errors }: SectionProps) {
  return (
    <Section id="agent-permissions" title="Permissions">
      <PermissionGrid
        name="permission"
        value={form.permissions}
        onChange={(permissions) => set({ permissions })}
      />
      {errors.permissions && <small className="error-text">{errors.permissions}</small>}
    </Section>
  );
}
