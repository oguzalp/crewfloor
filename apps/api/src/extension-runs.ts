import { DrizzleQueryError } from 'drizzle-orm';
import { z } from 'zod';
import { commandRuleSchema, redact, type RunInput } from '@crewfloor/shared';
import type { Tx } from './db.js';
import { installedExtensions, type LoadedApiExtension } from './extensions.js';

/** The queued run an extension is asked about (#17). */
export type StartingRun = {
  id: string;
  projectId: string;
  taskId: string | null;
  agentId: string | null;
  provider: string;
  /** The runner that will execute it. */
  runnerId: string;
};
/** What a run gets from an extension. Stored with the launch command, so never put a secret here. */
export type RunAdditions = {
  /** Variables for the agent's process; `null` removes one. */
  env?: Record<string, string | null>;
  /** Added after the agent's own instructions. */
  instructions?: string;
  /** Never-allow command rules, such as `sf org delete:*`. They win over the agent's own rules. */
  deny?: string[];
};
/** `hold` keeps the run queued and asks again at the next tick; `refuse` ends it as failed. */
export type BeforeRun = (
  tx: Tx,
  run: StartingRun,
) => Promise<{ hold: string } | { refuse: string } | RunAdditions | void>;

const line = z.string().trim().min(1);
const answerSchema = z.union([
  z.object({ hold: line }).strict(),
  z.object({ refuse: line }).strict(),
  z
    .object({
      env: z
        .record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), z.string().max(10000).nullable())
        .default({}),
      instructions: z.string().trim().max(20000).default(''),
      deny: z.array(commandRuleSchema).max(50).default([]),
    })
    .strict(),
]);
type Additions = Required<RunAdditions>;
export type StartAnswer = { hold: string } | { refuse: string } | { add: Additions };

/**
 * Asks every extension about a run that is about to launch. The first hold or refusal stands. Each
 * is asked in a savepoint: one that fails holds this run with its error, and `tx` stays usable.
 */
export async function askExtensions(
  tx: Tx,
  run: StartingRun,
  extensions: LoadedApiExtension[] = installedExtensions(),
): Promise<StartAnswer> {
  const add: Additions = { env: {}, instructions: '', deny: [] };
  for (const { manifest, beforeRun } of extensions) {
    if (!beforeRun) continue;
    const say = (text: string) => redact(`${manifest.name}: ${text}`).slice(0, 500) as string;
    try {
      const answer = answerSchema.parse((await tx.transaction((sp) => beforeRun(sp, run))) ?? {});
      if ('hold' in answer) return { hold: say(answer.hold) };
      if ('refuse' in answer) return { refuse: say(answer.refuse) };
      Object.assign(add.env, answer.env);
      add.instructions = [add.instructions, answer.instructions].filter(Boolean).join('\n\n');
      add.deny.push(...answer.deny);
    } catch (e) {
      // A failed query's own message is the whole SQL; its cause says what was wrong.
      const error = e instanceof DrizzleQueryError && e.cause ? e.cause : e;
      return { hold: say(error instanceof Error ? error.message : String(error)) };
    }
  }
  return { add };
}

type Launch = Pick<
  RunInput,
  'provider' | 'instructions' | 'permissions' | 'commandRules' | 'disallowedTools'
>;
/** The parts of a launch payload that the extensions' additions change. */
export function withAdditions(input: Partial<Launch>, { env, instructions, deny }: Additions) {
  return {
    ...(Object.keys(env).length ? { runEnv: env } : {}),
    ...(instructions
      ? { instructions: [input.instructions, instructions].filter(Boolean).join('\n\n') }
      : {}),
    ...(deny.length
      ? {
          commandRules: {
            allow: input.commandRules?.allow ?? [],
            deny: [...new Set([...(input.commandRules?.deny ?? []), ...deny])],
          },
        }
      : {}),
    // Claude Code answers from its own deny list first, as with the agent's rules (#26).
    ...(deny.length && input.provider === 'claude' && input.permissions?.bash !== 'deny'
      ? {
          disallowedTools: [
            ...new Set([...(input.disallowedTools ?? []), ...deny.map((r) => `Bash(${r})`)]),
          ],
        }
      : {}),
  };
}
