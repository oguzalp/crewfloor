import { parseClaudeLine } from './claude-transcript.js';
import { parseCodexLine } from './codex-rollout.js';
import { findCodexRollout, isRolloutOf, resolveRollout } from './codex-rollout-path.js';
import { resolveTranscript, subagentTranscripts, type TranscriptLine } from './transcript-tail.js';

export type TranscriptProvider = 'claude' | 'codex';

/** What differs between the Claude transcript (#238) and the Codex rollout (#239) tails. */
export type TranscriptSource = {
  title: string;
  /** Claude subagent hooks read the parent's transcript; Codex subagent rollouts are not read. */
  tailsSubagentHooks: boolean;
  /** The file to read for a root session: the hook's path, the remembered one, or a found one. */
  locate(owner: string, hookPath?: string, remembered?: string): Promise<string | undefined>;
  /** The validated real path; throws `TranscriptPathError`. */
  resolve(file: string, owner: string): Promise<string>;
  subagents(root: string): Promise<{ agentId: string; file: string }[]>;
  parse(raw: string): TranscriptLine | null;
};

export const transcriptSources: Record<TranscriptProvider, TranscriptSource> = {
  claude: {
    title: 'Claude Code',
    tailsSubagentHooks: true,
    locate: async (_owner, hookPath, remembered) => hookPath ?? remembered,
    resolve: (file) => resolveTranscript(file),
    subagents: (root) => subagentTranscripts(root),
    parse: parseClaudeLine,
  },
  codex: {
    title: 'Codex',
    tailsSubagentHooks: false,
    // A hook path naming another session's rollout is ignored rather than followed.
    locate: async (owner, hookPath, remembered) =>
      (hookPath && isRolloutOf(hookPath, owner) ? hookPath : undefined) ??
      remembered ??
      (await findCodexRollout(owner)) ??
      undefined,
    resolve: (file, owner) => resolveRollout(file, owner),
    subagents: async () => [],
    parse: parseCodexLine,
  },
};

export const isTranscriptProvider = (provider: string): provider is TranscriptProvider =>
  provider in transcriptSources;
