import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { capBytes, externalContentSchema } from '../packages/shared/src';
import { normalizeHook } from '../apps/runner/src/local-observation';
import {
  captureLevel,
  readCaptureLevels,
  readLocalObservation,
  setCaptureLevel,
} from '../apps/runner/src/local-observation-state';
import { runnerConfig } from '../apps/runner/src/config';

let temp: string;
const original = runnerConfig.state;
const stateFile = () => path.join(temp, 'local-observation.json');
const hooksDir = () => path.join(temp, 'hooks');
beforeAll(async () => {
  temp = await fs.mkdtemp(path.join(os.tmpdir(), 'external-capture-'));
  runnerConfig.state = temp;
});
afterAll(async () => {
  runnerConfig.state = original;
  await fs.rm(temp, { recursive: true, force: true });
});
beforeEach(async () => {
  await fs.rm(hooksDir(), { recursive: true, force: true });
});

function invokeHook(provider: string, payload: unknown) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [
      path.resolve('apps/runner/src/hook.mjs'),
      hooksDir(),
      provider,
      'global',
    ]);
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}`))));
    child.stdin.end(JSON.stringify(payload));
  });
}
async function recorded() {
  const files = await fs.readdir(hooksDir());
  expect(files).toHaveLength(1);
  return JSON.parse(await fs.readFile(path.join(hooksDir(), files[0]), 'utf8')).data;
}
const postToolUse = {
  hook_event_name: 'PostToolUse',
  session_id: 'root',
  cwd: '/outside',
  tool_name: 'Bash',
  tool_use_id: 'toolu_1',
  tool_input: { command: 'ls -la' },
  tool_response: { stdout: 'README.md' },
  transcript_path: '/home/me/.claude/projects/x/root.jsonl',
  permission_mode: 'default',
  prompt: 'PRIVATE',
  user_email: 'private@example.invalid',
};

describe('hook helper capture levels', () => {
  it('keeps exactly the metadata whitelist at status level, also for an old boolean-only file', async () => {
    await fs.writeFile(stateFile(), JSON.stringify({ claude: true }));
    await invokeHook('claude', postToolUse);
    expect(await recorded()).toEqual({
      hook_event_name: 'PostToolUse',
      session_id: 'root',
      cwd: '/outside',
      tool_name: 'Bash',
    });
  });
  it.each(['activity', 'full'])(
    'keeps content fields at %s level, never the email',
    async (level) => {
      await fs.writeFile(stateFile(), JSON.stringify({ claude: true, capture: { claude: level } }));
      await invokeHook('claude', postToolUse);
      const data = await recorded();
      expect(data).toMatchObject({
        tool_input: '{"command":"ls -la"}',
        tool_response: '{"stdout":"README.md"}',
        tool_use_id: 'toolu_1',
        transcript_path: postToolUse.transcript_path,
        permission_mode: 'default',
        prompt: 'PRIVATE',
      });
      expect(JSON.stringify(data)).not.toContain('private@example');
    },
  );
  it('caps each content field at 64 KB and keeps provider-specific fields', async () => {
    await fs.writeFile(
      stateFile(),
      JSON.stringify({ cursor: true, capture: { cursor: 'activity' } }),
    );
    await invokeHook('cursor', {
      hook_event_name: 'postToolUse',
      conversation_id: 'root',
      workspace_roots: ['/outside'],
      tool_name: 'Shell',
      tool_output: 'x'.repeat(200 * 1024),
      generation_id: 'gen-1',
    });
    const data = await recorded();
    expect(data.tool_output).toHaveLength(64 * 1024);
    expect(data.generation_id).toBe('gen-1');
  });
  it('ignores an unknown level and records nothing when monitoring is off', async () => {
    await fs.writeFile(
      stateFile(),
      JSON.stringify({ codex: true, capture: { codex: 'everything' } }),
    );
    await invokeHook('codex', { ...postToolUse });
    expect(await recorded()).not.toHaveProperty('tool_input');
    await fs.rm(hooksDir(), { recursive: true, force: true });
    await fs.writeFile(stateFile(), JSON.stringify({ codex: false, capture: { codex: 'full' } }));
    await invokeHook('codex', postToolUse);
    await expect(fs.readdir(hooksDir())).rejects.toThrow();
  });
});

describe('runner capture state', () => {
  it('stores the level next to the boolean flags and reads defaults for old files', async () => {
    await fs.writeFile(stateFile(), JSON.stringify({ claude: true, codex: false }));
    expect(await captureLevel('claude')).toBe('status');
    await setCaptureLevel('claude', 'activity');
    expect(JSON.parse(await fs.readFile(stateFile(), 'utf8'))).toEqual({
      claude: true,
      codex: false,
      capture: { claude: 'activity' },
    });
    expect(await readLocalObservation()).toEqual({ claude: true, codex: false });
    expect(await readCaptureLevels()).toEqual({ claude: 'activity' });
  });
});

describe('normalizeHook content', () => {
  const base = { session_id: 'root', cwd: '/some/project' };
  const raw = {
    ...base,
    ...postToolUse,
    tool_input: '{"command":"ls"}',
    tool_response: 'token=abc123 done',
  };
  it('adds no content at status level', () => {
    const data = normalizeHook('claude', raw, 'status');
    expect(data).not.toHaveProperty('content');
    expect(data).not.toHaveProperty('transcriptPath');
  });
  it('maps each event to one redacted item and keeps the transcript path', () => {
    const data = normalizeHook('claude', raw, 'activity')!;
    expect(data.content).toEqual([
      {
        kind: 'tool_result',
        text: 'token=[REDACTED] done',
        toolName: 'Bash',
        toolUseId: 'toolu_1',
        data: { permissionMode: 'default' },
        key: 'tool_result:toolu_1',
      },
    ]);
    expect(data.transcriptPath).toBe(postToolUse.transcript_path);
    expect(externalContentSchema.parse(data.content)).toHaveLength(1);
    const prompt = normalizeHook(
      'codex',
      { ...base, hook_event_name: 'UserPromptSubmit', prompt: 'Fix it', turn_id: 't1' },
      'full',
    )!;
    expect(prompt.content).toEqual([{ kind: 'prompt', text: 'Fix it', data: { turnId: 't1' } }]);
    const reply = normalizeHook(
      'cursor',
      {
        conversation_id: 'c',
        workspace_roots: ['/p'],
        hook_event_name: 'afterAgentResponse',
        text: 'Done',
      },
      'activity',
    )!;
    expect(reply.content).toEqual([{ kind: 'assistant', text: 'Done' }]);
    const call = normalizeHook(
      'claude',
      {
        ...base,
        hook_event_name: 'PreToolUse',
        tool_name: 'Read',
        tool_use_id: 'u',
        tool_input: '{"file_path":"/a"}',
      },
      'activity',
    )!;
    expect(call.content).toEqual([
      {
        kind: 'tool_call',
        text: '{"file_path":"/a"}',
        toolName: 'Read',
        toolUseId: 'u',
        key: 'tool_use:u',
      },
    ]);
    // The transcript tail keys a prompt by the same prompt id (#238).
    const keyed = normalizeHook(
      'claude',
      { ...base, hook_event_name: 'UserPromptSubmit', prompt: 'Go', prompt_id: 'p1' },
      'full',
    )!;
    expect(keyed.content).toEqual([
      { kind: 'prompt', text: 'Go', data: { promptId: 'p1' }, key: 'prompt:p1' },
    ]);
  });
  it('caps text at 32 KB and rejects a relative transcript path', () => {
    const data = normalizeHook(
      'claude',
      {
        ...base,
        hook_event_name: 'UserPromptSubmit',
        prompt: 'é'.repeat(40000),
        transcript_path: 'rel.jsonl',
      },
      'activity',
    )!;
    expect(new TextEncoder().encode(data.content![0].text!).length).toBeLessThanOrEqual(32 * 1024);
    expect(data).not.toHaveProperty('transcriptPath');
  });
  it('skips events without content', () => {
    expect(
      normalizeHook('claude', { ...base, hook_event_name: 'SessionStart' }, 'activity'),
    ).not.toHaveProperty('content');
  });
});

describe('capBytes', () => {
  it('never splits a multi-byte character', () => {
    expect(capBytes('aé', 2)).toBe('a');
    expect(capBytes('abc', 10)).toBe('abc');
  });
});
