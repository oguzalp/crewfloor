import os from 'node:os';
import { query, type ModelInfo, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { CatalogModel } from '@crewfloor/shared';
import { providerEnvironment, runnerConfig } from './config.js';

// Claude Code answers its control requests within seconds; a stuck start is cut off here.
const TIMEOUT_MS = 30_000;

export type SupportedModels = () => Promise<ModelInfo[]>;

/**
 * Asks Claude Code itself which models the host's own sign-in may use (the `/model` list). The
 * session gets no prompt, so nothing is sent to a model and nothing is billed; it is closed as soon
 * as the list arrives. Runs on the sign-in use the host's own Claude Code, so its list is the right
 * one: the SDK's bundled copy does not know models released after it. The host's user settings apply, so an `availableModels` limit narrows it.
 */
const listWith = async (executable?: string) => {
  // A prompt stream that never yields: the session starts, answers control requests, and waits.
  async function* idle(): AsyncGenerator<SDKUserMessage> {
    yield await new Promise<SDKUserMessage>(() => {});
  }
  const session = query({
    prompt: idle(),
    options: {
      cwd: os.homedir(),
      env: providerEnvironment('claude'),
      ...(executable ? { pathToClaudeCodeExecutable: executable } : {}),
      settingSources: ['user'],
      persistSession: false,
      // Listing needs no tools: no MCP server or claude.ai connector is started for it.
      mcpServers: {},
      strictMcpConfig: true,
      settings: { disableClaudeAiConnectors: true },
    },
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      session.supportedModels(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Claude Code did not answer in time')),
          TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
    session.close();
  }
};

/** The host's Claude Code; the SDK's bundled copy when that one is missing or cannot answer. */
export const hostSupportedModels = async (list: (executable?: string) => Promise<ModelInfo[]>) => {
  try {
    return await list(runnerConfig.claude);
  } catch {
    return list();
  }
};
export const sdkSupportedModels: SupportedModels = () => hostSupportedModels(listWith);

/**
 * The local sign-in's models with their API ids: an alias row (`sonnet`) is listed under the id it
 * resolves to, named as Claude Code names it. The `default` row is left to the picker's "Runtime
 * default"; the model it resolves to is marked as the default instead.
 */
export async function claudeLocalModels(list: SupportedModels = sdkSupportedModels) {
  const rows = await list();
  const fallback = rows.find((m) => m.value === 'default')?.resolvedModel;
  const out: CatalogModel[] = [];
  for (const m of rows) {
    const id = (m.resolvedModel || m.value).trim();
    if (m.value === 'default' || !id || /\s/.test(id)) continue;
    out.push({
      id: id.slice(0, 200),
      name: m.displayName ? m.displayName.slice(0, 200) : null,
      contextLength: null,
      inputPrice: null,
      outputPrice: null,
      cacheReadPrice: null,
      cacheWritePrice: null,
      isDefault: id === fallback,
    });
  }
  return out;
}
