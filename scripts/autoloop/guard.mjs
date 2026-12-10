// PreToolUse hook for the autonomous dev loop (wired in scripts/autoloop/settings.json).
//
// Claude Code runs this before every Bash / Edit / Write call of the loop session and of
// the subagents it spawns. It gets the tool call as JSON on stdin. Exit code 2 blocks the
// call, and the text on stderr is shown to Claude as the reason, so it can pick another way.
// Exit 0 lets the call through (auto mode still applies its own checks on top).
//
// This is the hard guardrail layer: the prompt asks nicely, this file enforces.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const RULES = [
  // [pattern on the Bash command, reason shown to Claude]
  [
    /\bgit\s+push\b[^;&|]*[\s:+](main|master)(?=[\s;&|]|$)/,
    'Never push to main. Push the issue branch only.',
  ],
  [
    /\bgit\s+push\b[^;&|]*--force(?!-with-lease)/,
    'Plain --force is blocked; use --force-with-lease on your own branch.',
  ],
  [
    /\bgh\s+pr\s+merge\b/,
    'The loop session never merges. Only scripts/autoloop/loop.sh merges, and only behind AUTOLOOP_AUTO_MERGE=1.',
  ],
  [
    /\bgh\s+api\b[^;&|]*\/merge\b/,
    'Merging through the API is blocked for the same reason as gh pr merge.',
  ],
  [/\bgh\s+issue\s+close\b/, 'Issues close when their PR is merged; do not close them by hand.'],
  [
    /\bdocker[\s-]+compose\b[^;&|]*\bdown\b[^;&|]*\s-v\b/,
    'Never `docker compose down -v`: it deletes the local database volume.',
  ],
  [/\bdocker\s+(volume\s+(rm|prune)|system\s+prune)\b/, 'Deleting Docker volumes is blocked.'],
  [/\bpnpm\s+(run\s+)?test:live\b/, 'test:live uses paid providers; Oguz runs it by hand.'],
  [/--no-verify\b/, 'Never skip git hooks.'],
];

// Files the loop must not change: its own guardrails and the agent rules it runs under.
const PROTECTED_PATHS = [
  /scripts\/autoloop\//,
  /\.claude\/(settings|agents|skills)/,
  /\.github\/workflows\//,
];

function block(reason) {
  process.stderr.write(`Blocked by autoloop guard: ${reason}\n`);
  process.exit(2);
}

function currentBranch() {
  try {
    return execFileSync('git', ['branch', '--show-current'], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

const call = JSON.parse(readFileSync(0, 'utf8'));
const input = call.tool_input ?? {};

if (call.tool_name === 'Bash') {
  const command = String(input.command ?? '');
  for (const [pattern, reason] of RULES) if (pattern.test(command)) block(reason);
  // A bare `git push` while main is checked out would push main.
  if (/\bgit\s+push\b/.test(command) && currentBranch() === 'main') {
    block('You are on main. Create or check out the issue branch before pushing.');
  }
} else if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(call.tool_name)) {
  const file = String(input.file_path ?? input.notebook_path ?? '');
  if (PROTECTED_PATHS.some((p) => p.test(file)))
    block(`${file} is protected during an unattended run.`);
}
process.exit(0);
