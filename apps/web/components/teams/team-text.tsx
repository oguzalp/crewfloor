import type { AgentBrowser, CommandRules, Permissions } from '@crewfloor/shared';
import { permissionLabels } from '../shell/lib/format';

/** Someone else's text, exactly as it is in the file: never rendered as Markdown. */
export function TeamText({ label, text }: { label: string; text: string }) {
  if (!text) return null;
  return (
    <div>
      <div className="text-xs text-muted">{label}</div>
      <pre
        tabIndex={0}
        aria-label={label}
        className="m-0 max-h-48 overflow-auto rounded-control border border-line p-2 text-xs whitespace-pre-wrap"
      >
        {text}
      </pre>
    </div>
  );
}

const levels = { allow: 'Allow', ask: 'Ask', deny: 'Block' };

/** What the agent gets; where the file asks for something else, that is named next to it. */
export function TeamRights({
  permissions,
  rules,
  file,
}: {
  permissions: Permissions;
  rules: CommandRules;
  file: { permissions: Permissions; rules: CommandRules };
}) {
  const lists = [
    ['Always allowed commands', rules.allow],
    ['Never allowed commands', rules.deny],
    ['In the file, not applied', file.rules.allow.filter((x) => !rules.allow.includes(x))],
  ] as const;
  return (
    <div className="flex flex-col gap-2 text-sm">
      <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-1">
        {(Object.keys(permissions) as (keyof Permissions)[]).map((key) => (
          <div key={key} className="flex justify-between gap-2">
            <dt>{permissionLabels[key]}</dt>
            <dd className="m-0">
              {levels[permissions[key]]}
              {permissions[key] !== file.permissions[key] && (
                <span className="text-muted"> (file: {levels[file.permissions[key]]})</span>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {lists.map(
        ([label, list]) =>
          list.length > 0 && (
            <div key={label}>
              {label}: <code className="break-words">{list.join(', ')}</code>
            </div>
          ),
      )}
    </div>
  );
}

export function Tick({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input
        type="checkbox"
        className="mt-1 size-3.5 accent-accent"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>{children}</span>
    </label>
  );
}

/** `list` with `item` added or taken out. */
export const toggled = <T,>(list: T[], item: T, on: boolean) =>
  on ? [...list, item] : list.filter((x) => x !== item);

/** #285: says so when an imported agent would have a browser. */
export function TeamBrowser({ browser }: { browser: AgentBrowser }) {
  if (browser.mode === 'off') return null;
  return (
    <div className="text-sm">
      Has its own browser on the runner machine and{' '}
      {browser.withoutAsking ? 'uses it without asking' : 'asks before each step in it'}.
    </div>
  );
}
