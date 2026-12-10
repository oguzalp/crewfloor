/**
 * Scripted provider events for the public demo's fake runner (docs/DEPLOYMENT.md, "Public demo").
 * Every value here is fictional: no model is called, no file is read, nothing is billed. The shapes
 * match what apps/runner emits for Claude and Codex, so the API stores and shows them unchanged.
 */
import { createHash, randomUUID } from 'node:crypto';

export type DemoProvider = 'claude' | 'codex';
export interface DemoStep {
  /** Wait before this event, in milliseconds at speed 1. */
  delayMs: number;
  type: 'status' | 'session' | 'message' | 'tool' | 'usage' | 'artifact' | 'approval';
  data: Record<string, unknown>;
}
export interface ScenarioInput {
  runId: string;
  provider: DemoProvider;
  model: string;
  prompt: string;
  path: string;
  effort?: string | null;
}

/** A small seeded generator, so one run id always plays the same script. */
export function rng(seed: string) {
  let a = createHash('sha256').update(seed).digest().readUInt32LE(0);
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)],
    chance: (p: number) => next() < p,
  };
}

type Kind = 'web' | 'api' | 'salesforce' | 'qa' | 'design' | 'docs' | 'review' | 'support';

/** Files, commands and wording per kind of work, picked by keywords in the prompt. */
const kinds: Record<
  Kind,
  { files: string[]; tests: string[]; search: string[]; summary: string[] }
> = {
  web: {
    files: [
      'apps/web/app/settings/page.tsx',
      'apps/web/components/onboarding/checklist.tsx',
      'apps/web/components/ui/empty-state.tsx',
      'apps/web/lib/api.ts',
      'apps/web/app/(auth)/reset-password/page.tsx',
    ],
    tests: ['pnpm --filter web test', 'pnpm --filter web lint', 'pnpm playwright test onboarding'],
    search: ['useWorkspace', 'EmptyState', 'resetPassword', 'aria-live'],
    summary: [
      'The page now renders the new state and keeps keyboard focus where it was.',
      'Added the component, wired it to the existing API client and covered it with two tests.',
    ],
  },
  api: {
    files: [
      'apps/api/src/routes/export.ts',
      'apps/api/src/services/billing.ts',
      'apps/api/src/db/migrations/0031_export_jobs.sql',
      'apps/api/src/auth/password-reset.ts',
      'apps/api/test/export.test.ts',
    ],
    tests: ['pnpm --filter api test', 'pnpm --filter api typecheck', 'pnpm test:integration'],
    search: ['exportJob', 'retryAfter', 'createToken', 'rateLimit'],
    summary: [
      'The handler is idempotent now: a retried request returns the stored result instead of a second job.',
      'Added the migration and the service method; the integration test covers the failure path too.',
    ],
  },
  salesforce: {
    files: [
      'force-app/main/default/classes/LumenSyncService.cls',
      'force-app/main/default/classes/LumenSyncServiceTest.cls',
      'force-app/main/default/lwc/lumenNotes/lumenNotes.js',
      'force-app/main/default/lwc/lumenNotes/lumenNotes.html',
      'force-app/main/default/triggers/ContactTrigger.trigger',
    ],
    tests: [
      'sf apex run test --class-names LumenSyncServiceTest --result-format human',
      'sf project deploy validate --source-dir force-app',
      'npm run test:unit -- lumenNotes',
    ],
    search: ['with sharing', 'Database.update', '@AuraEnabled', 'Limits.getQueries'],
    summary: [
      'The trigger handler is bulk-safe now: one SOQL query and one DML per 200 records, covered at 94%.',
      'The LWC reads notes through a cacheable Apex method and shows an empty state for new contacts.',
    ],
  },
  qa: {
    files: [
      'tests/e2e/export.spec.ts',
      'tests/e2e/onboarding.spec.ts',
      'tests/fixtures/accounts.ts',
      'playwright.config.ts',
    ],
    tests: ['pnpm playwright test --repeat-each 20 export', 'pnpm test', 'pnpm playwright test'],
    search: ['waitForTimeout', 'toBeVisible', 'retries', 'flaky'],
    summary: [
      'The flake came from a fixed sleep racing the export job; the test now waits for the job row instead. 20 of 20 passes.',
      'Added the missing cases and removed two sleeps; the suite is 18 s faster.',
    ],
  },
  design: {
    files: [
      'design/empty-states.md',
      'apps/web/components/ui/empty-state.tsx',
      'apps/web/styles/tokens.css',
    ],
    tests: ['pnpm --filter web storybook:build', 'pnpm --filter web test -- empty-state'],
    search: ['--color-muted', 'EmptyState', 'illustration'],
    summary: [
      'Three empty states with one primary action each; copy and spacing follow the tokens.',
      'Updated the contrast of muted text to 4.8:1 in both themes.',
    ],
  },
  docs: {
    files: ['docs/api/reference.md', 'docs/getting-started.md', 'README.md', 'docs/changelog.md'],
    tests: ['pnpm docs:build', 'pnpm docs:links'],
    search: ['## Authentication', 'curl -X', 'TODO'],
    summary: [
      'The reference covers every public endpoint with a request and a response example.',
      'Rewrote the getting-started guide around the five-minute path; all links check out.',
    ],
  },
  review: {
    files: ['apps/api/src/routes/export.ts', 'apps/web/lib/api.ts', 'apps/api/test/export.test.ts'],
    tests: ['gh pr diff 142', 'pnpm test', 'pnpm lint'],
    search: ['catch (', 'any', 'console.log'],
    summary: [
      'Two findings: a missing await on the cleanup call and an unchecked user id. Everything else looks good.',
      'No blocking findings. One suggestion: move the retry limit to config.',
    ],
  },
  support: {
    files: ['support/triage.md', 'support/macros/export-failed.md'],
    tests: ['lumen tickets list --status new'],
    search: ['export', 'password', 'billing'],
    summary: [
      'Triaged 14 new tickets: 9 answered with macros, 3 filed as bugs, 2 handed to billing.',
      'Grouped this week’s tickets: export timeouts are the top issue (31%).',
    ],
  },
};

export function kindOf(prompt: string): Kind {
  const p = prompt.toLowerCase();
  if (/apex|salesforce|lwc|trigger|soql/.test(p)) return 'salesforce';
  if (/review|pull request|\bpr\b/.test(p)) return 'review';
  if (/flaky|test|qa|regression/.test(p)) return 'qa';
  if (/design|empty state|contrast|figma/.test(p)) return 'design';
  if (/docs|reference|guide|readme|changelog/.test(p)) return 'docs';
  if (/ticket|support|triage/.test(p)) return 'support';
  if (/api|endpoint|migration|webhook|export|billing|rate limit/.test(p)) return 'api';
  return 'web';
}

const toolResult = (name: string, arg: string) =>
  name === 'Read'
    ? `(${arg}: ${120 + (arg.length % 7) * 31} lines)`
    : name === 'Grep'
      ? `${2 + (arg.length % 5)} matches`
      : name === 'Edit'
        ? `Updated ${arg}`
        : 'ok';

function diffFor(files: string[], r: ReturnType<typeof rng>) {
  return files
    .map((file) => {
      const n = r.int(3, 40);
      return [
        `diff --git a/${file} b/${file}`,
        `--- a/${file}`,
        `+++ b/${file}`,
        `@@ -${n},6 +${n},9 @@`,
        `-  // TODO: handle this case`,
        `+  if (!input) return emptyResult();`,
        `+  // Handled here so callers never see a partial result.`,
        `+  const result = await load(input);`,
      ].join('\n');
    })
    .join('\n');
}

/**
 * The event script for one run. `approval` asks for one permission midway (git push or a deploy),
 * as an agent whose permissions say "ask" would.
 */
export function scenario(
  input: ScenarioInput,
  options: { approval?: boolean; fail?: boolean } = {},
): DemoStep[] {
  const r = rng(input.runId);
  const kind = kinds[kindOf(input.prompt)];
  const files = [...kind.files].sort(() => r.next() - 0.5).slice(0, r.int(2, 3));
  const worktree = `${input.path}/.worktrees/${input.runId.slice(0, 8)}`;
  const nativeId = randomUUID();
  const steps: DemoStep[] = [];
  const add = (delayMs: number, type: DemoStep['type'], data: Record<string, unknown>) =>
    steps.push({ delayMs, type, data });
  const title = input.prompt.split('\n')[0].slice(0, 120);

  add(800, 'status', { status: 'running', worktree });
  add(600, 'session', {
    nativeId,
    provider: input.provider,
    root: true,
    title,
    path: worktree,
    status: 'running',
    evidence: 'provider_event',
    effort: { requested: input.effort ?? null, applied: input.effort ?? null },
  });
  add(2500, 'message', {
    text: r.pick([
      `I'll start by reading the code around this change.`,
      `Let me look at how this works today before changing it.`,
      `Starting with the files this task touches.`,
    ]),
    delta: false,
  });
  let n = 0;
  const tool = (name: string, toolInput: Record<string, unknown>, arg: string) => {
    const id = `toolu_${input.runId.slice(0, 6)}${n++}`;
    add(r.int(2000, 5000), 'tool', { name, input: toolInput, id, phase: 'started' });
    add(r.int(1200, 4000), 'tool', { id, result: toolResult(name, arg), phase: 'completed' });
  };
  const query = r.pick(kind.search);
  tool('Grep', { pattern: query, path: '.' }, query);
  for (const file of files) tool('Read', { file_path: `${worktree}/${file}` }, file);
  add(r.int(3000, 6000), 'message', {
    text: r.pick([
      `Found it. ${files[0].split('/').pop()} handles this, so the change belongs there.`,
      `The current code skips the empty case. I'll handle it in ${files[0].split('/').pop()} and add a test.`,
    ]),
    delta: false,
  });
  if (input.provider === 'claude' && r.chance(0.4)) {
    const sub = randomUUID();
    const subTitle = r.pick(['Explore', 'code-reviewer', 'test-writer']);
    add(1500, 'session', {
      nativeId: sub,
      provider: 'claude',
      parentId: nativeId,
      title: subTitle,
      status: 'running',
      evidence: 'provider_event',
    });
    add(r.int(6000, 12000), 'session', {
      nativeId: sub,
      provider: 'claude',
      parentId: nativeId,
      title: subTitle,
      status: 'completed',
      evidence: 'provider_event',
    });
  }
  for (const file of files)
    tool('Edit', { file_path: `${worktree}/${file}`, old_string: '…', new_string: '…' }, file);

  const tokens = { input: r.int(60_000, 260_000), output: r.int(6_000, 40_000) };
  const usage = (scale: number) =>
    input.provider === 'codex'
      ? {
          total: {
            inputTokens: Math.round(tokens.input * scale * 1.6),
            cachedInputTokens: Math.round(tokens.input * scale * 0.6),
            outputTokens: Math.round(tokens.output * scale),
          },
          threadId: nativeId,
          model: input.model,
        }
      : {
          modelUsage: {
            [input.model]: {
              inputTokens: Math.round(tokens.input * scale * 0.2),
              outputTokens: Math.round(tokens.output * scale),
              cacheReadInputTokens: Math.round(tokens.input * scale * 0.7),
              cacheCreationInputTokens: Math.round(tokens.input * scale * 0.1),
            },
          },
        };
  add(500, 'usage', usage(0.5));

  const command = r.pick(kind.tests);
  tool('Bash', { command, description: 'Run the checks' }, command);
  if (options.fail) {
    const failed = r.int(1, 3);
    add(r.int(2000, 4000), 'message', {
      text: `${failed} check${failed > 1 ? 's' : ''} still fail after two attempts. Stopping here so a person can look before I change more.`,
      delta: false,
    });
    add(800, 'usage', usage(0.8));
    add(500, 'artifact', { kind: 'diff', text: diffFor(files, r), path: worktree });
    add(500, 'status', {
      status: 'failed',
      error: `${command}: ${failed} failing (simulated)`,
    });
    return steps;
  }
  add(r.int(2000, 4000), 'message', {
    text: r.pick([
      'Checks pass. Committing the change on the run branch.',
      'All green. Preparing the branch for review.',
    ]),
    delta: false,
  });
  if (options.approval) {
    const deploy = kindOf(input.prompt) === 'salesforce';
    add(1500, 'approval', {
      approvalId: randomUUID(),
      toolName: 'Bash',
      input: {
        command: deploy
          ? 'sf project deploy start --source-dir force-app --target-org lumen-uat'
          : `git push -u origin crewfloor/${input.runId.slice(0, 8)}`,
        description: deploy ? 'Deploy to the UAT sandbox' : 'Push the run branch',
      },
    });
  }
  add(r.int(1500, 3000), 'usage', usage(1));
  add(500, 'artifact', { kind: 'diff', text: diffFor(files, r), path: worktree });
  add(1500, 'message', { text: r.pick(kind.summary), delta: false });
  add(800, 'status', { status: 'completed' });
  return steps;
}
