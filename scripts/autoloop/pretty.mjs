// Turns `claude -p --output-format stream-json --verbose` into a short live log.
// The full JSON stream is kept by `tee` in .review/autoloop/logs/; this only prints a summary:
// Claude's text, each tool call in one line, and the measured cost at the end.
import { createInterface } from 'node:readline';

const short = (s, n = 110) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const time = () => new Date().toTimeString().slice(0, 8);
const started = Date.now(); // `duration_ms` is missing from some result events: fall back to wall clock

function describeTool({ name, input = {} }) {
  if (name === 'Bash') return `$ ${input.command}`;
  if (name === 'Task' || name === 'Agent')
    return `agent ${input.subagent_type ?? ''}: ${input.description ?? ''}`;
  if (input.file_path) return `${name} ${input.file_path}`;
  if (input.pattern) return `${name} ${input.pattern}`;
  return name;
}

for await (const line of createInterface({ input: process.stdin })) {
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    continue; // not JSON (should not happen); the raw log still has it
  }
  const indent = event.parent_tool_use_id ? '    ' : '  '; // subagent calls are indented
  if (event.type === 'assistant') {
    for (const part of event.message?.content ?? []) {
      if (part.type === 'text' && part.text.trim()) {
        console.log(`${time()}${indent}${short(part.text.trim().replace(/\s+/g, ' '), 160)}`);
      }
      if (part.type === 'tool_use') console.log(`${time()}${indent}→ ${short(describeTool(part))}`);
    }
  }
  if (
    event.type === 'system' &&
    event.subtype === 'task_updated' &&
    event.patch?.status === 'killed'
  ) {
    console.log(
      `${time()}  ⚠ a background task was killed when the session ended (its work may be unfinished)`,
    );
  }
  if (event.type === 'result') {
    const cost = event.total_cost_usd == null ? 'n/a' : `$${event.total_cost_usd.toFixed(2)}`;
    const minutes = Math.round((event.duration_ms ?? Date.now() - started) / 60000);
    console.log(
      `${time()}  ■ ${event.is_error ? 'ended with an error' : 'finished'}: ${event.num_turns} turns, ${minutes} min, cost ${cost} (as reported by Claude Code)`,
    );
  }
}
