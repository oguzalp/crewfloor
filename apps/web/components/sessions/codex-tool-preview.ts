import type { RequestPreview } from '@crewfloor/shared';

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown) => (typeof value === 'string' ? value : '');

/** Codex's shell tools, by the name the rollout (#239) or the hook gives them. */
const shellTools = ['shell', 'shell_command', 'exec_command', 'container.exec', 'local_shell'];

/** `["bash", "-lc", "cmd"]` reads as `cmd`; any other argv as its words joined by spaces. */
function argvText(argv: unknown[]) {
  const words = argv.map(String);
  if (words.length === 3 && /(^|\/)(ba|z)?sh$/.test(words[0]) && /^-l?c$/.test(words[1]))
    return words[2];
  return words.join(' ');
}

function commandText(input: Json) {
  const command = input.command ?? input.cmd;
  if (Array.isArray(command)) return argvText(command);
  return str(command);
}

/** Files an `apply_patch` envelope touches, from its `*** Add/Update/Delete File:` headers. */
function patchFiles(patch: string) {
  const files = [...patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map((m) => m[1]);
  return files.length ? files.join(', ') : 'apply_patch';
}

/**
 * Codex tool input as the chip shows it: shell calls as their command in mono, `apply_patch`
 * as its patch with added lines green and removed lines red. Null for other tools. `input` is
 * the parsed JSON body; a freeform `apply_patch` body is not JSON and arrives as `text`.
 */
export function codexToolPreview(
  toolName: string,
  input: unknown,
  text: string | null,
): RequestPreview | null {
  if (toolName === 'apply_patch') {
    const patch = isObject(input) ? str(input.input) || str(input.command) : (text ?? '');
    return patch ? { kind: 'diff', title: patchFiles(patch), body: patch } : null;
  }
  if (!isObject(input)) return null;
  if (shellTools.includes(toolName) || (toolName === 'Bash' && Array.isArray(input.command))) {
    const body = commandText(input);
    const cwd = str(input.workdir) || str(input.working_directory) || undefined;
    return body ? { kind: 'command', title: toolName, body, cwd } : null;
  }
  return null;
}
