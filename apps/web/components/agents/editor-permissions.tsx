import { useState } from 'react';
import {
  commandRuleRuntimes,
  type CommandRules,
  type Permissions,
  type Runtime,
} from '@crewfloor/shared';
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

const lines = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

/** One rule per line; keeps the typed text so a trailing newline is not swallowed. */
function RuleList({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: string[];
  onChange: (next: string[]) => void;
  disabled: boolean;
}) {
  const [text, setText] = useState(value.join('\n'));
  return (
    <label className="field">
      <span>{label}</span>
      <textarea
        aria-label={label}
        rows={3}
        value={lines(text).join('\n') === value.join('\n') ? text : value.join('\n')}
        disabled={disabled}
        placeholder={label.startsWith('Never') ? 'sf:*' : 'pnpm test:*\ngit diff:*'}
        onChange={(e) => {
          setText(e.target.value);
          onChange(lines(e.target.value));
        }}
      />
    </label>
  );
}

/**
 * #26: Claude Code Bash rules (`npm test:*`) under Run commands; the agent editor and
 * Settings → Policies share it. Deny wins; an allowed command never reaches the approval inbox.
 */
export function CommandRulesFields({
  value,
  onChange,
  bash,
}: {
  value: CommandRules;
  onChange: (next: CommandRules) => void;
  bash: Permissions['bash'];
}) {
  const off = bash === 'deny';
  return (
    <div className="mb-2 grid gap-2">
      <small className="text-xs text-faint">
        {off
          ? 'Run commands is blocked, so these rules are ignored.'
          : 'One rule per line, as in Claude Code: pnpm test:* matches any command starting with pnpm test. Never allow wins over Always allow.'}
      </small>
      <RuleList
        label="Always allow commands"
        value={value.allow}
        disabled={off}
        onChange={(allow) => onChange({ ...value, allow })}
      />
      <RuleList
        label="Never allow commands"
        value={value.deny}
        disabled={off}
        onChange={(deny) => onChange({ ...value, deny })}
      />
    </div>
  );
}

export function PermissionsSection({ form, set, errors }: SectionProps) {
  const rules = commandRuleRuntimes.includes(form.runtime as Runtime);
  return (
    <Section id="agent-permissions" title="Permissions">
      <PermissionGrid
        name="permission"
        value={form.permissions}
        onChange={(permissions) => set({ permissions })}
      />
      {errors.permissions && <small className="error-text">{errors.permissions}</small>}
      {rules ? (
        <CommandRulesFields
          value={form.commandRules}
          bash={form.permissions.bash}
          onChange={(commandRules) => set({ commandRules })}
        />
      ) : (
        <small className="text-xs text-faint">
          Command rules apply to Claude agents only; this runtime follows Run commands alone.
        </small>
      )}
      {errors.commandRules && <small className="error-text">{errors.commandRules}</small>}
    </Section>
  );
}
