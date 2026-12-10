import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { redact, type CaptureLevel, type LocalProvider } from '@crewfloor/shared';
import { runnerConfig } from './config.js';
import { hookContent } from './hook-content.js';
import {
  queueObservationChange,
  readLocalObservation,
  updateObservationState,
} from './local-observation-state.js';

export { localProviders, type LocalProvider } from '@crewfloor/shared';
export { readLocalObservation };
const commonEvents = [
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PermissionRequest',
  'SubagentStart',
  'SubagentStop',
  'Stop',
  'SessionEnd',
];
export const hookEvents: Record<LocalProvider, string[]> = {
  claude: [...commonEvents, 'PostToolUseFailure', 'StopFailure', 'Notification'],
  codex: [...commonEvents, 'Interrupt'],
  cursor: [
    'sessionStart',
    'sessionEnd',
    'beforeSubmitPrompt',
    'preToolUse',
    'postToolUse',
    'postToolUseFailure',
    'subagentStart',
    'subagentStop',
    'afterAgentResponse',
    'stop',
  ],
};
const quote = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";
export function globalHookFile(provider: LocalProvider) {
  return path.join(
    provider === 'codex'
      ? process.env.CODEX_HOME || path.join(os.homedir(), '.codex')
      : provider === 'claude'
        ? process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')
        : path.join(os.homedir(), '.cursor'),
    provider === 'claude' ? 'settings.json' : 'hooks.json',
  );
}

/** Merge only our exact command. Never replace a provider's permissions or other hooks. */
export async function configureGlobalHooks(
  provider: LocalProvider,
  enabled: boolean,
  file = globalHookFile(provider),
) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  let previous: string | null = null;
  try {
    if ((await fs.lstat(file)).isSymbolicLink())
      throw new Error('Refusing symlinked hook settings');
    previous = await fs.readFile(file, 'utf8');
  } catch (e: any) {
    if (e.code !== 'ENOENT') throw e;
  }
  const config = previous === null ? {} : JSON.parse(previous);
  if (!config || Array.isArray(config) || typeof config !== 'object')
    throw new Error('Invalid hook settings');
  config.hooks ||= {};
  if (Array.isArray(config.hooks) || typeof config.hooks !== 'object')
    throw new Error('Invalid hooks');
  if (provider === 'cursor') {
    if (config.version !== undefined && config.version !== 1)
      throw new Error('Unsupported Cursor hooks version');
    config.version = 1;
  }
  const command = [
    process.execPath,
    path.join(import.meta.dirname, 'hook.mjs'),
    path.join(runnerConfig.state, 'hooks'),
    provider,
    'global',
  ]
    .map(quote)
    .join(' ');
  for (const event of hookEvents[provider]) {
    const rules = config.hooks[event] || [];
    if (!Array.isArray(rules)) throw new Error(`Invalid ${event} hooks`);
    const next = rules.flatMap((rule: any) => {
      if (provider === 'cursor') return rule.command === command ? [] : [rule];
      if (!Array.isArray(rule.hooks)) throw new Error(`Invalid ${event} hook rule`);
      if (!rule.hooks.some((h: any) => h.command === command)) return [rule];
      const hooks = rule.hooks.filter((h: any) => h.command !== command);
      return hooks.length ? [{ ...rule, hooks }] : [];
    });
    if (enabled)
      next.push(
        provider === 'cursor'
          ? { command, timeout: 5 }
          : {
              ...(event === 'Notification' ? { matcher: 'permission_prompt' } : {}),
              hooks: [
                {
                  type: 'command',
                  command,
                  timeout: event === 'SessionEnd' || event === 'Interrupt' ? 3 : 5,
                },
              ],
            },
      );
    if (next.length) config.hooks[event] = next;
    else delete config.hooks[event];
  }
  const content = JSON.stringify(config, null, 2) + '\n';
  if (content === previous || (!enabled && previous === null)) return;
  if (previous !== null)
    await fs.writeFile(`${file}.crewfloor-backup-${randomUUID()}`, previous, {
      flag: 'wx',
      mode: 0o600,
    });
  const tmp = `${file}.crewfloor-${randomUUID()}.tmp`;
  await fs.writeFile(tmp, content, { flag: 'wx', mode: 0o600 });
  await fs.rename(tmp, file);
}

export function setLocalObservation(provider: LocalProvider, enabled: boolean) {
  return queueObservationChange(async () => {
    const save = () => updateObservationState((state) => ({ ...state, [provider]: enabled }));
    // Disable the helper first so cached hooks also stop reporting immediately.
    if (!enabled) await save();
    await configureGlobalHooks(provider, enabled);
    if (enabled) await save();
  });
}

/**
 * Documented metadata and Claude response text. Prompts, tool input and results and final replies
 * are added only at `activity` or `full` capture level, redacted and capped (#236).
 */
export function normalizeHook(
  provider: LocalProvider,
  d: Record<string, any>,
  level: CaptureLevel = 'status',
) {
  const event = d.hook_event_name;
  if (!hookEvents[provider].includes(event)) return null;
  if (event === 'Notification' && d.notification_type !== 'permission_prompt') return null;
  const kind = event.toLowerCase();
  const child = kind.startsWith('subagent');
  const parent =
    provider === 'cursor' ? d.parent_conversation_id || d.conversation_id : d.session_id;
  const nativeId = child
    ? d.agent_id || d.subagent_id
    : provider === 'cursor'
      ? d.conversation_id || d.session_id
      : d.session_id;
  const cwd = d.cwd || d.workspace_roots?.[0];
  if (
    typeof nativeId !== 'string' ||
    !nativeId ||
    nativeId.length > 300 ||
    typeof cwd !== 'string' ||
    !path.isAbsolute(cwd) ||
    cwd.includes('\0')
  )
    return null;
  let status = 'running';
  let activity = 'Working';
  const tool = typeof d.tool_name === 'string' ? redact(d.tool_name).slice(0, 100) : 'tool';
  if (kind === 'sessionstart') {
    status = 'idle';
    activity = 'Session opened';
  } else if (kind === 'sessionend') {
    status = 'unknown';
    activity = 'Session closed';
  } else if (kind === 'userpromptsubmit' || kind === 'beforesubmitprompt')
    activity = 'Prompt submitted';
  else if (kind === 'pretooluse') activity = `Using ${tool}`;
  else if (kind === 'posttooluse') activity = `Finished ${tool}`;
  else if (kind === 'posttoolusefailure') activity = `${tool} failed`;
  else if (kind === 'permissionrequest' || kind === 'notification') {
    status = 'waiting_approval';
    activity = 'Waiting for approval in provider';
  } else if (kind === 'subagentstart') activity = 'Subagent started';
  else if (kind === 'stop' || kind === 'subagentstop') {
    status = d.status === 'error' ? 'failed' : d.status === 'aborted' ? 'interrupted' : 'idle';
    activity =
      status === 'idle'
        ? 'Response finished'
        : status === 'failed'
          ? 'Provider reported an error'
          : 'Turn interrupted';
  } else if (kind === 'stopfailure') {
    status = 'failed';
    activity = 'Provider reported an error';
  } else if (kind === 'interrupt') {
    status = 'interrupted';
    activity = 'Turn interrupted';
  } else if (kind === 'afteragentresponse') activity = 'Assistant response received';
  const message =
    provider === 'claude' &&
    ['stop', 'subagentstop', 'stopfailure'].includes(kind) &&
    typeof d.last_assistant_message === 'string'
      ? String(redact(d.last_assistant_message)).slice(0, 12000)
      : '';
  return {
    nativeId,
    provider,
    ...(child && typeof parent === 'string' ? { parentId: parent } : {}),
    title: `${provider === 'claude' ? 'Claude Code' : provider === 'codex' ? 'Codex' : 'Cursor'}${child ? ' subagent' : ' session'}`,
    path: cwd,
    status,
    evidence: 'hook',
    event,
    activity,
    ...(message ? { message } : {}),
    ...(level === 'status' ? {} : hookContent(kind, d)),
    ...(typeof d.model === 'string' ? { model: redact(d.model).slice(0, 100) } : {}),
  };
}
