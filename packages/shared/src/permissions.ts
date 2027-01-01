import type { CommandRules, Permissions } from './agents';

export type PermissionCategory = keyof Permissions;
export type PermissionDecision = 'allow' | 'ask' | 'deny';

const claudeTools: Record<string, PermissionCategory> = {
  Read: 'read',
  Glob: 'read',
  Grep: 'read',
  Edit: 'write',
  Write: 'write',
  NotebookEdit: 'write',
  WebFetch: 'external',
  WebSearch: 'external',
};
// shortcut: the project's default branch is assumed to be main or master; read it from the
// repository when a project uses another name.
const defaultBranches = ['main', 'master'];
const forceFlag = /^(?:-[a-zA-Z]*f[a-zA-Z]*|--force(?:-with-lease|-if-includes)?(?:=.*)?|\+.*)$/;

// Shell-string matching is best effort: worktrees are change isolation, not a sandbox.
// What the shell joins is joined first: a line ended with a backslash, and empty quotes in a word.
const segments = (command: string) =>
  command
    .replace(/\\\r?\n/g, '')
    .replace(/(?<=\w)(?:""|'')(?=\w)/g, '')
    .split(/&&|\|\||[;|\n&()`]|\$\(/);
const words = (segment: string) =>
  segment
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/^['"]+|['"]+$/g, ''))
    .filter(Boolean);
/** The Git subcommand of a segment and its arguments, skipping global options; null if not Git. */
function gitCommand(segment: string) {
  const w = words(segment);
  const git = w.findIndex((x) => x === 'git' || x.endsWith('/git'));
  if (git < 0) return null;
  for (let i = git + 1; i < w.length; i++) {
    if (!w[i].startsWith('-')) return { sub: w[i], args: w.slice(i + 1) };
    if (w[i] === '-C' || w[i] === '-c') i++;
  }
  return null;
}
/** Arguments after `push` when the segment is a `git … push` invocation. */
function pushArguments(segment: string) {
  const git = gitCommand(segment);
  return git?.sub === 'push' ? git.args : null;
}
const isDefault = (ref: string) => defaultBranches.includes(ref.replace(/^refs\/heads\//, ''));
/**
 * #43: a run stays on its own `crewfloor/<run id>` branch. Checking out, recreating or moving the
 * default branch is refused; restoring files from it (`git checkout main -- path`) is not.
 */
function movesDefaultBranch(segment: string) {
  const git = gitCommand(segment);
  if (!git) return false;
  const { sub, args } = git;
  const names = args.filter((a) => !a.startsWith('-'));
  if (sub === 'checkout' || sub === 'switch') {
    if (args.includes('--')) return false;
    return names.length > 0 && isDefault(names[0]);
  }
  if (sub === 'branch') {
    const flags = args.filter((a) => a.startsWith('-')).join(' ');
    // -m/-c rename or copy: either name may be the default; -f/-d forces or deletes the first.
    if (/(^|\s)(-[a-zA-Z]*[mMcC]|--(move|copy))\b/.test(flags)) return names.some(isDefault);
    if (/(^|\s)(-[a-zA-Z]*[fdD]|--(force|delete))\b/.test(flags))
      return names.length > 0 && isDefault(names[0]);
    return false;
  }
  if (sub === 'update-ref') return names.some((n) => isDefault(n) && n.startsWith('refs/heads/'));
  return false;
}

/** `gh pr merge`, wherever its flags (`-R owner/repo`) stand. */
function mergesPullRequest(segment: string) {
  const w = words(segment);
  const gh = w.findIndex((x) => x === 'gh' || x.endsWith('/gh'));
  if (gh < 0) return false;
  const pr = w.indexOf('pr', gh + 1);
  if (pr < 0) return false;
  let next = pr + 1;
  while (w[next]?.startsWith('-')) next += /^(-R|--repo)$/.test(w[next]) ? 2 : 1;
  return w[next] === 'merge';
}

export function classifyCommand(command: string): PermissionCategory[] {
  const found = new Set<PermissionCategory>(['bash']);
  for (const segment of segments(command)) {
    if (pushArguments(segment)) found.add('push');
    if (mergesPullRequest(segment) || /\bgh\s+api\b.*\/merge\b/.test(segment)) found.add('merge');
  }
  return [...found];
}

/** Why a command is refused whatever the agent's permissions say, or null. */
export function alwaysDenied(command: string): string | null {
  for (const segment of segments(command)) {
    const args = pushArguments(segment);
    if (/\bgit\b/.test(segment) && words(segment).includes('--no-verify'))
      return 'Skipping Git hooks with --no-verify is never allowed';
    if (movesDefaultBranch(segment))
      return 'Runs work on their own branch: checking out or moving the default branch is never allowed';
    if (!args) continue;
    if (args.some((a) => forceFlag.test(a))) return 'Force-pushing is never allowed';
    // --all and --mirror include the default branch.
    if (args.some((a) => a === '--all' || a === '--mirror'))
      return 'Pushing to the default branch is never allowed';
    const targets = args.filter((a) => !a.startsWith('-')).slice(1);
    const destination = (ref: string) =>
      ref
        .split(':')
        .pop()!
        .replace(/^refs\/heads\//, '');
    if (targets.some((ref) => defaultBranches.includes(destination(ref))))
      return 'Pushing to the default branch is never allowed';
  }
  return null;
}

const text = (value: unknown) =>
  Array.isArray(value) ? value.join(' ') : typeof value === 'string' ? value : '';

/** The shell command of a Claude Bash permission request, else null. */
export function bashCommand(request: Record<string, unknown>): string | null {
  if (request.toolName !== 'Bash') return null;
  return text((request.input as { command?: unknown } | null)?.command) || null;
}

/** #114: an ACP `session/request_permission` request, as the ACP adapter passes it on. */
export const ACP_PERMISSION = 'session/request_permission';
const acpKinds: Record<string, PermissionCategory> = {
  read: 'read',
  search: 'read',
  edit: 'write',
  delete: 'write',
  move: 'write',
  fetch: 'external',
};
/** The shell command of an ACP `execute` tool call: OpenCode and most agents send `command`. */
function acpCommand(request: Record<string, unknown>) {
  const input = (request.input ?? {}) as Record<string, unknown>;
  return text(input.command) || text(input.cmd);
}

/** Maps a Claude (`toolName`), Codex or ACP (`method`) permission request to its categories. */
export function classifyRequest(request: Record<string, unknown>): PermissionCategory[] {
  if (request.method === ACP_PERMISSION) {
    if (request.kind === 'execute') return classifyCommand(acpCommand(request));
    const kind = acpKinds[text(request.kind)];
    return kind ? [kind] : [];
  }
  if (typeof request.toolName === 'string') {
    const tool = request.toolName;
    if (tool === 'Bash')
      return classifyCommand(text((request.input as { command?: unknown } | null)?.command));
    if (tool.startsWith('mcp__')) return ['external'];
    return claudeTools[tool] ? [claudeTools[tool]] : [];
  }
  if (request.method === 'item/fileChange/requestApproval') return ['write'];
  if (request.method === 'item/commandExecution/requestApproval')
    return request.networkApprovalContext ? ['external'] : classifyCommand(text(request.command));
  return [];
}

export interface RequestPreview {
  kind: 'command' | 'diff' | 'file' | 'text';
  title: string;
  body: string;
  cwd?: string;
  reason?: string;
}
const previewLimit = 4000;
const cap = (value: string) =>
  value.length > previewLimit ? `${value.slice(0, previewLimit)}\n…truncated` : value;
const prefixed = (mark: string, value: string) =>
  value
    .split('\n')
    .map((line) => mark + line)
    .join('\n');

/** One `name: value` line per input field, without the JSON around it. */
const inputLines = (input: Record<string, unknown>) =>
  Object.entries(input)
    .map(([name, value]) => `${name}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .join('\n');

/** A readable summary of a provider permission request for the approval card. */
export function requestPreview(request: Record<string, unknown>): RequestPreview {
  const input = (request.input ?? {}) as Record<string, unknown>;
  const reason = text(request.reason) || text(request.decisionReason) || undefined;
  if (request.toolName === 'Bash')
    return { kind: 'command', title: 'Bash', body: cap(text(input.command)), reason };
  if (request.toolName === 'Edit')
    return {
      kind: 'diff',
      title: text(input.file_path) || 'Edit',
      body: cap(
        `${prefixed('-', text(input.old_string))}\n${prefixed('+', text(input.new_string))}`,
      ),
      reason,
    };
  if (request.toolName === 'Write')
    return {
      kind: 'file',
      title: text(input.file_path) || 'Write',
      body: cap(text(input.content).split('\n').slice(0, 40).join('\n')),
      reason,
    };
  if (request.method === 'item/commandExecution/requestApproval')
    return {
      kind: 'command',
      title: 'Command',
      body: cap(text(request.command)),
      cwd: text(request.cwd) || undefined,
      reason,
    };
  if (request.method === 'item/fileChange/requestApproval')
    return { kind: 'text', title: 'File change', body: 'The diff is on the run page.', reason };
  if (request.method === ACP_PERMISSION) {
    const title = text(request.title) || 'Tool call';
    if (request.kind === 'execute')
      return { kind: 'command', title, body: cap(acpCommand(request)), reason };
    return { kind: 'text', title, body: cap(JSON.stringify(input, null, 2)), reason };
  }
  return {
    kind: 'text',
    title: text(request.toolName) || 'Request',
    // #285: what an MCP tool is asked to do, such as the code to run in a page.
    body: text(request.toolName).startsWith('mcp__') ? cap(inputLines(input)) : '',
    reason,
  };
}

const neverRemembered: PermissionCategory[] = ['push', 'merge'];
/** The categories "always allow" may write, or null when it is not offered. */
export function rememberable(categories: PermissionCategory[]): PermissionCategory[] | null {
  return categories.length && !categories.some((c) => neverRemembered.includes(c))
    ? categories
    : null;
}

/** #120: the shell command of a Claude Bash, Codex command or ACP `execute` request, else ''. */
export function requestCommand(request: Record<string, unknown>) {
  if (request.method === ACP_PERMISSION)
    return request.kind === 'execute' ? acpCommand(request) : '';
  if (request.toolName === 'Bash')
    return text((request.input as { command?: unknown } | null)?.command);
  if (request.method === 'item/commandExecution/requestApproval') return text(request.command);
  return '';
}

/** File paths a request touches: Claude file tools, ACP tool inputs and locations. */
function requestPaths(request: Record<string, unknown>): string[] {
  const input = (request.input ?? {}) as Record<string, unknown>;
  const paths = [input.file_path, input.notebook_path, input.path, input.filePath].map(text);
  if (Array.isArray(request.locations))
    for (const l of request.locations) paths.push(text((l as { path?: unknown } | null)?.path));
  return paths.filter(Boolean);
}
/** One spelling per path: no `.`, `..` or double slash, and no case, as macOS ignores it. */
function plainPath(p: string) {
  const parts: string[] = [];
  for (const part of p.split('/')) {
    if (part === '..' && parts.length && parts.at(-1) !== '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return ((p.startsWith('/') ? '/' : '') + parts.join('/')).toLowerCase();
}
/**
 * #14: the runner's own credentials (its `.env`, its key) are off limits to every agent, whatever
 * its permissions. Best effort, like all shell matching here: agents still run as the runner's
 * OS user (ADR 0002), so a command that builds the path at run time gets past it.
 */
export function credentialAccess(
  request: Record<string, unknown>,
  protectedPaths: readonly string[] | null | undefined,
): string | null {
  if (!protectedPaths?.length) return null;
  const shielded = protectedPaths.map(plainPath).filter(Boolean);
  // A content search of a folder reads the files in it.
  const searches = request.toolName === 'Grep' || request.kind === 'search';
  const touches = (given: string) => {
    const p = plainPath(given);
    // A relative path that leaves the working folder: only its end can be compared.
    const end = p.startsWith('../') ? p.replace(/^(\.\.\/)+/, '/') : null;
    return shielded.some(
      (s) =>
        p === s ||
        p.startsWith(`${s}/`) ||
        (end !== null && s.endsWith(end)) ||
        (searches && s.startsWith(p.endsWith('/') ? p : `${p}/`)),
    );
  };
  const command = requestCommand(request)
    .toLowerCase()
    .replace(/\/(?:\.?\/)+/g, '/');
  if (requestPaths(request).some(touches) || shielded.some((s) => command.includes(s)))
    return "Agents may not read or change the runner's own credentials";
  return null;
}

const strictness: PermissionDecision[] = ['allow', 'ask', 'deny'];

/** `npm test:*` matches by leading words, anything else the whole command (#26 syntax). */
function ruleMatches(segmentWords: string[], rule: string) {
  const prefix = rule.endsWith(':*');
  const ruleWords = words(prefix ? rule.slice(0, -2) : rule);
  if (!ruleWords.length) return false;
  if (!prefix && ruleWords.length !== segmentWords.length) return false;
  return ruleWords.every((w, i) => segmentWords[i] === w);
}

/**
 * #120: a command's verdict from an agent's command rules, for every runtime. A never rule matching
 * any part of a compound command refuses it; always allow needs every part to match a rule.
 */
export function commandRuleDecision(
  command: string,
  rules: CommandRules | null | undefined,
): { decision: 'allow' | 'deny'; rule: string } | null {
  if (!rules || (!rules.allow.length && !rules.deny.length) || !command.trim()) return null;
  const parts = segments(command)
    .map(words)
    .filter((w) => w.length);
  for (const part of parts) {
    const rule = rules.deny.find((r) => ruleMatches(part, r));
    if (rule) return { decision: 'deny', rule };
  }
  const allowedBy = parts.map((part) => rules.allow.find((r) => ruleMatches(part, r)));
  if (parts.length && allowedBy.every(Boolean)) return { decision: 'allow', rule: allowedBy[0]! };
  return null;
}

/**
 * Decides a provider permission request from the agent's permissions. Unknown requests, and
 * launches without an agent, ask as before; a compound command takes its strictest category.
 */
export function decide(
  permissions: Permissions | null | undefined,
  request: Record<string, unknown>,
  rules?: CommandRules | null,
  protectedPaths?: readonly string[] | null,
): { decision: PermissionDecision; reason?: string } {
  const command = requestCommand(request);
  const hard = alwaysDenied(command) ?? credentialAccess(request, protectedPaths);
  if (hard) return { decision: 'deny', reason: hard };
  let categories = classifyRequest(request);
  // #120: the agent's command rules, unless Run commands is blocked outright.
  const ruled = permissions?.bash === 'deny' ? null : commandRuleDecision(command, rules);
  if (ruled?.decision === 'deny')
    return { decision: 'deny', reason: `the never-allow rule ${ruled.rule} matches this command` };
  // An always-allow rule answers Run commands only: push and merge keep their own setting.
  if (ruled) {
    categories = categories.filter((c) => c !== 'bash');
    if (!categories.length) return { decision: 'allow' };
  }
  if (!permissions || !categories.length) return { decision: 'ask' };
  const decision = categories
    .map((c) => permissions[c])
    .reduce((a, b) => (strictness.indexOf(b) > strictness.indexOf(a) ? b : a));
  const denied = categories.filter((c) => permissions[c] === 'deny');
  return decision === 'deny'
    ? { decision, reason: `This agent's permissions deny ${denied.join(' and ')}` }
    : { decision };
}
