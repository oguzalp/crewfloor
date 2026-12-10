import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
// No API credentials, provider decisions, or transcript reads. Prompts and tool payloads are kept
// only when the user picked the activity or full capture level for this provider (#236).
const dir = process.argv[2];
const provider = process.argv[3] || 'claude';
const global = process.argv[4] === 'global';
const CONTENT_MAX = 64 * 1024;
// Documented content fields per provider (Claude, Codex and Cursor hook references).
const contentFields = {
  claude: ['error'],
  codex: ['turn_id'],
  cursor: ['tool_output', 'text', 'generation_id'],
};
let text = '';
let level = 'status';
try {
  if (global) {
    const state = JSON.parse(
      await fs.readFile(path.join(dir, '..', 'local-observation.json'), 'utf8'),
    );
    if (!state[provider]) throw new Error('Observation disabled');
    if (['activity', 'full'].includes(state.capture?.[provider])) level = state.capture[provider];
  }
  for await (const chunk of process.stdin) {
    text += chunk;
    if (text.length > 1024 * 1024) throw new Error('Hook input too large');
  }
  const raw = JSON.parse(text);
  // At status level drop prompts, tool arguments/results, email, and transcripts. Claude's
  // documented Stop payload includes the rendered assistant response without transcript access.
  const fields = [
    'hook_event_name',
    'session_id',
    'conversation_id',
    'parent_conversation_id',
    'agent_id',
    'subagent_id',
    'cwd',
    'tool_name',
    'model',
    'status',
    'notification_type',
  ];
  if (
    provider === 'claude' &&
    ['Stop', 'SubagentStop', 'StopFailure'].includes(raw.hook_event_name) &&
    typeof raw.last_assistant_message === 'string'
  )
    fields.push('last_assistant_message');
  const data = Object.fromEntries(
    fields
      .filter((key) => typeof raw[key] === 'string')
      .map((key) => [key, raw[key].slice(0, 2000)]),
  );
  if (level !== 'status')
    for (const key of [
      'prompt',
      'tool_input',
      'tool_response',
      'tool_use_id',
      'transcript_path',
      'prompt_id',
      'permission_mode',
      'last_assistant_message',
      ...(contentFields[provider] ?? []),
    ]) {
      if (raw[key] === undefined || raw[key] === null) continue;
      const value = typeof raw[key] === 'string' ? raw[key] : JSON.stringify(raw[key]);
      data[key] = value.slice(0, CONTENT_MAX);
    }
  if (Array.isArray(raw.workspace_roots))
    data.workspace_roots = raw.workspace_roots
      .filter((root) => typeof root === 'string')
      .slice(0, 20)
      .map((root) => root.slice(0, 2000));
  await fs.mkdir(dir, { recursive: true });
  const id = randomUUID();
  const temp = path.join(dir, `.${id}.tmp`);
  await fs.writeFile(
    temp,
    JSON.stringify({ id, provider, global, data, at: new Date().toISOString() }),
    {
      mode: 0o600,
    },
  );
  await fs.rename(temp, path.join(dir, `${id}.json`));
} catch {
  /* Best-effort discovery or cleanup: unavailable sources are skipped. */
} finally {
  // These providers accept an empty JSON object as a neutral hook response.
  if (provider === 'codex' || provider === 'cursor') process.stdout.write('{}');
}
