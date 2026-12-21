import {
  acpAgents,
  type AcpAgent,
  type CommandRules,
  type Permissions,
  type RunInput,
} from '@crewfloor/shared';
import {
  controlPlaneSecrets,
  credentialPaths,
  resolveSecret,
  runnerConfig,
  withRunEnv,
} from './config.js';

/** #114: how Crewfloor launches one ACP agent. Code, never user input. */
export interface AcpProfile {
  id: AcpAgent;
  label: string;
  command: string;
  args: string[];
  env: (input: RunInput) => NodeJS.ProcessEnv;
}

type Level = 'allow' | 'ask' | 'deny';
/**
 * OpenCode's own permission rules for a run. Everything asks, so each call reaches Crewfloor's
 * `session/request_permission` answer (decide(), the inbox, the push guard); denied categories are
 * also denied inside OpenCode. Reads stay quiet when the agent allows them. Platform tools
 * (`crewfloor_*`) are gated by the API, as for Claude and Codex.
 */
export function opencodePermission(
  p: Permissions | undefined,
  rules?: CommandRules | null,
  protectedPaths: readonly string[] = [],
): Record<string, Level | Record<string, Level>> {
  const gate = (level: Level | undefined): Level => (level === 'deny' ? 'deny' : 'ask');
  const read: Level = p?.read === 'allow' ? 'allow' : gate(p?.read);
  // #14: a quiet read never reaches decide(), so the runner's credential files are denied here.
  const shield = (level: Level) =>
    protectedPaths.length && level !== 'deny'
      ? { '*': level, ...Object.fromEntries(protectedPaths.map((f) => [f, 'deny' as const])) }
      : level;
  return {
    '*': 'ask',
    read: shield(read),
    glob: read,
    grep: read,
    list: read,
    // A skill is instructions to read (#114 live test: OpenCode found the repository's skills).
    skill: read,
    edit: shield(gate(p?.write)),
    bash: shellRules(gate(p?.bash), p?.bash === 'deny' ? null : rules),
    webfetch: gate(p?.external),
    websearch: gate(p?.external),
    external_directory: 'ask',
    'crewfloor_*': 'allow',
  };
}

/**
 * #120: never-allow rules as OpenCode shell patterns after the default (last match wins), so they
 * hold inside OpenCode too. Always-allow rules stay with Crewfloor: every call still asks, and
 * decide() checks each part of a compound command before allowing it.
 */
function shellRules(
  level: Level,
  rules: CommandRules | null | undefined,
): Level | Record<string, Level> {
  if (!rules?.deny.length) return level;
  const pattern = (rule: string) => (rule.endsWith(':*') ? `${rule.slice(0, -2)} *` : rule);
  return {
    '*': level,
    ...Object.fromEntries(rules.deny.map((r) => [pattern(r), 'deny' as const])),
  };
}

/** Host env for OpenCode: no control-plane secrets; a connection's key under OpenCode's own name. */
function opencodeEnv(input: RunInput): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of controlPlaneSecrets) delete env[key];
  const connection = input.connection;
  if (connection && !connection.kind.endsWith('_local_login')) {
    const secret = resolveSecret(connection);
    if (connection.credentialRef) delete env[connection.credentialRef];
    if (connection.kind === 'openrouter_key') env.OPENROUTER_API_KEY = secret;
    if (connection.kind === 'anthropic_key') env.ANTHROPIC_API_KEY = secret;
  }
  // Inline config outranks the worktree's opencode.json (OpenCode config precedence), so a
  // repository cannot widen the run's permissions. Sharing is off: runs stay on this host.
  env.OPENCODE_CONFIG_CONTENT = JSON.stringify({
    ...(input.model ? { model: input.model } : {}),
    share: 'disabled',
    autoupdate: false,
    permission: opencodePermission(input.permissions, input.commandRules, credentialPaths()),
  });
  return env;
}

const profiles: Record<AcpAgent, Omit<AcpProfile, 'id' | 'label'>> = {
  opencode: {
    get command() {
      return runnerConfig.opencode;
    },
    args: ['acp'],
    env: (input) => withRunEnv(opencodeEnv(input), input),
  },
};

export function acpProfile(id: AcpAgent | null | undefined): AcpProfile {
  const key = id ?? 'opencode';
  const profile = profiles[key];
  if (!profile) throw new Error(`Unknown ACP agent: ${key}`);
  return { id: key, label: acpAgents[key].label, ...profile, command: profile.command };
}
