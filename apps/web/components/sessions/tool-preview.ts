import { requestPreview, type RequestPreview } from '@crewfloor/shared';
import { codexToolPreview } from './codex-tool-preview';

type Json = Record<string, unknown>;

/** Hook bodies are JSON the runner stringified and may have cut at 32 KB; null when unreadable. */
function parse(text: string | null): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown) => (typeof value === 'string' ? value : '');
const prefixed = (mark: string, value: string) =>
  value
    .split('\n')
    .map((line) => mark + line)
    .join('\n');

/**
 * How a tool call's input reads in its chip: Bash as a command, Edit and MultiEdit as a red/green
 * diff and Write as a file, like the approval card; Read as its path; Codex shell and
 * apply_patch calls as a command and a patch; anything else as JSON.
 */
export function toolPreview(toolName: string, text: string | null): RequestPreview {
  const input = parse(text);
  const codex = codexToolPreview(toolName, input, text);
  if (codex) return codex;
  if (!isObject(input)) return { kind: 'text', title: toolName, body: text ?? '' };
  if (['Bash', 'Edit', 'Write'].includes(toolName)) return requestPreview({ toolName, input });
  if (toolName === 'MultiEdit') {
    const edits = Array.isArray(input.edits) ? input.edits.filter(isObject) : [];
    return {
      kind: 'diff',
      title: str(input.file_path) || 'MultiEdit',
      body: edits
        .map((e) => `${prefixed('-', str(e.old_string))}\n${prefixed('+', str(e.new_string))}`)
        .join('\n'),
    };
  }
  if (toolName === 'Read') return { kind: 'file', title: str(input.file_path) || 'Read', body: '' };
  return { kind: 'text', title: toolName, body: JSON.stringify(input, null, 2) };
}

/** A tool result as text: Bash stdout and stderr, Codex `output`, other JSON pretty-printed. */
export function resultText(text: string | null) {
  const value = parse(text);
  if (typeof value === 'string') return value;
  if (isObject(value) && (typeof value.stdout === 'string' || typeof value.stderr === 'string'))
    return [str(value.stdout), str(value.stderr)].filter(Boolean).join('\n');
  // Older Codex shell results: `{"output": "...", "metadata": {"exit_code": 0, ...}}`.
  if (isObject(value) && typeof value.output === 'string') return value.output;
  if (value !== null) return JSON.stringify(value, null, 2);
  return text ?? '';
}

/** The one-line label after the tool name in a closed chip. */
export function toolSummary(preview: RequestPreview) {
  const line = preview.kind === 'command' ? preview.body.split('\n')[0] : preview.title;
  return line.length > 120 ? `${line.slice(0, 120)}…` : line;
}
