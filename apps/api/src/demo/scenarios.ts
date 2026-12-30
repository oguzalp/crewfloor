/**
 * Scripted provider events for the public demo's fake runner (docs/DEPLOYMENT.md, "Public demo").
 * Every value here is fictional: no model is called, no file is read, nothing is billed. The shapes
 * match what apps/runner emits for Claude and Codex, so the API stores and shows them unchanged.
 * What a run says and changes comes from its task's story (stories.ts).
 */
import { createHash, randomUUID } from 'node:crypto';
import type { StepReport } from '@crewfloor/shared';
import { stepPrompts, type DemoStepKind } from './seed-data.js';
import { storyFor } from './stories.js';
import type { DemoFile, DemoStory } from './story.js';

export type DemoProvider = 'claude' | 'codex';
export interface DemoStep {
  /** Wait before this event, in milliseconds at speed 1. */
  delayMs: number;
  /** `platform` is a call of a platform tool (`tool`, `body`); all others are runner events. */
  type: 'status' | 'session' | 'message' | 'tool' | 'usage' | 'artifact' | 'approval' | 'platform';
  data: Record<string, unknown>;
}
export interface ScenarioInput {
  runId: string;
  provider: DemoProvider;
  model: string;
  prompt: string;
  path: string;
  effort?: string | null;
  /** The session a chat message or an approved plan goes on with. */
  sessionId?: string | null;
}
export interface ScenarioOptions {
  approval?: boolean;
  fail?: boolean;
  /** Only plan (#188). */
  plan?: boolean;
  /** How often this task was worked on before: a review sends the first round back. */
  round?: number;
  /** The step has to end with a report that routes the workflow (#106). */
  report?: boolean;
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

/** Which step of a workflow a prompt belongs to; null for the work itself. */
export function stepOf(prompt: string): DemoStepKind | null {
  const kinds = Object.keys(stepPrompts) as DemoStepKind[];
  return kinds.find((k) => prompt.startsWith(stepPrompts[k].split('{{')[0]!)) ?? null;
}

/** The files as `git diff` prints them; changes of one file become its hunks. */
export function diffOf(files: DemoFile[]) {
  return [...new Set(files.map((f) => f.path))]
    .map((path) => {
      const parts = files.filter((f) => f.path === path);
      const isNew = parts[0]!.line === 0;
      let shift = 0;
      const hunks = parts.map(({ line, lines }) => {
        const count = (skip: string) => lines.filter((l) => l[0] !== skip).length;
        const [before, after] = [count('+'), count('-')];
        const head = `@@ -${line},${before} +${isNew ? 1 : line + shift},${after} @@`;
        shift += after - before;
        return [head, ...lines].join('\n');
      });
      return [
        `diff --git a/${path} b/${path}`,
        ...(isNew ? ['new file mode 100644', '--- /dev/null'] : [`--- a/${path}`]),
        `+++ b/${path}`,
        ...hunks,
      ].join('\n');
    })
    .join('\n');
}

const side = (file: DemoFile, skip: string) =>
  file.lines
    .filter((l) => l[0] !== skip)
    .map((l) => l.slice(1))
    .join('\n');

/** Collects one run's events. */
class Script {
  readonly steps: DemoStep[] = [];
  readonly r: ReturnType<typeof rng>;
  readonly worktree: string;
  private readonly session: string;
  private readonly tokens: { input: number; output: number };
  private tools = 0;

  constructor(private readonly input: ScenarioInput) {
    this.r = rng(input.runId);
    this.worktree = `${input.path}/.worktrees/${input.runId.slice(0, 8)}`;
    this.session = input.sessionId ?? randomUUID();
    this.tokens = { input: this.r.int(60_000, 260_000), output: this.r.int(6_000, 40_000) };
  }

  add(delayMs: number, type: DemoStep['type'], data: Record<string, unknown>) {
    this.steps.push({ delayMs, type, data });
  }

  start() {
    const { provider, effort, prompt } = this.input;
    this.add(1500, 'status', { status: 'running', worktree: this.worktree });
    this.add(1000, 'session', {
      nativeId: this.session,
      provider,
      root: true,
      title: prompt.split('\n')[0]!.slice(0, 120),
      path: this.worktree,
      status: 'running',
      evidence: 'provider_event',
      effort: { requested: effort ?? null, applied: effort ?? null },
    });
  }

  say(text: string, delayMs = this.r.int(6000, 14_000)) {
    this.add(delayMs, 'message', { text, delta: false });
  }

  tool(name: string, input: Record<string, unknown>, result: string, ms: [number, number]) {
    const id = `toolu_${this.input.runId.slice(0, 6)}${this.tools++}`;
    this.add(this.r.int(4000, 11_000), 'tool', { name, input, id, phase: 'started' });
    this.add(this.r.int(...ms), 'tool', { id, result, phase: 'completed' });
  }

  read(story: DemoStory, files: string[]) {
    if (story.search)
      this.tool(
        'Grep',
        { pattern: story.search, path: '.' },
        files.length ? files.join('\n') : 'No matches found',
        [800, 2500],
      );
    for (const file of files)
      this.tool('Read', { file_path: `${this.worktree}/${file}` }, `Read ${file}`, [600, 2000]);
  }

  /** One edit per change; **Changes** fills in after each, as a real runner reports it (#225). */
  change(files: DemoFile[], before: DemoFile[] = []) {
    files.forEach((file, i) => {
      const file_path = `${this.worktree}/${file.path}`;
      if (file.line === 0)
        this.tool(
          'Write',
          { file_path, content: side(file, '-') },
          `Created ${file.path}`,
          [1500, 4000],
        );
      else
        this.tool(
          'Edit',
          { file_path, old_string: side(file, '+'), new_string: side(file, '-') },
          `Updated ${file.path}`,
          [1500, 4000],
        );
      const text = diffOf([...before, ...files.slice(0, i + 1)]);
      this.add(600, 'artifact', { kind: 'diff', live: true, text, path: this.worktree });
    });
  }

  run(command: string, description: string, output: string) {
    this.tool('Bash', { command, description }, output, [12_000, 30_000]);
  }

  /** Usage so far, as each provider reports it. */
  usage(scale: number) {
    const { provider, model } = this.input;
    const part = (n: number, share: number) => Math.round(n * scale * share);
    const { input, output } = this.tokens;
    this.add(
      800,
      'usage',
      provider === 'codex'
        ? {
            total: {
              inputTokens: part(input, 1.6),
              cachedInputTokens: part(input, 0.6),
              outputTokens: part(output, 1),
            },
            threadId: this.session,
            model,
          }
        : {
            modelUsage: {
              [model]: {
                inputTokens: part(input, 0.2),
                outputTokens: part(output, 1),
                cacheReadInputTokens: part(input, 0.7),
                cacheCreationInputTokens: part(input, 0.1),
              },
            },
          },
    );
  }

  platform(tool: string, body: Record<string, unknown>) {
    this.add(1500, 'platform', { tool, body });
  }

  tests({ check, tests }: DemoStory) {
    if (tests)
      this.platform('report_tests', { failed: 0, ...tests, command: check?.command.slice(0, 500) });
  }

  end(files: DemoFile[], answer: string, report?: StepReport) {
    this.usage(1);
    if (files.length)
      this.add(800, 'artifact', { kind: 'diff', text: diffOf(files), path: this.worktree });
    this.say(answer, 3000);
    if (report) this.add(500, 'message', { kind: 'report', text: report.summary, report });
    this.add(1200, 'status', { status: 'completed' });
    return this.steps;
  }

  failed(files: DemoFile[], error: string) {
    this.usage(0.8);
    this.add(800, 'artifact', { kind: 'diff', text: diffOf(files), path: this.worktree });
    this.add(800, 'status', { status: 'failed', error });
    return this.steps;
  }
}

const reportOf = (status: StepReport['status'], summary: string): StepReport => ({
  status,
  summary,
  warnings: [],
  assumptions: [],
  questions: [],
  artifacts: [],
});

/** A workflow step after the work: it reads the change, checks it and reports. */
function checkStep(s: Script, kind: DemoStepKind, story: DemoStory, options: ScenarioOptions) {
  const sentBack = kind === 'review' && options.round === 1 ? story.sentBack : undefined;
  const files = [
    ...(story.files ?? []),
    ...(options.round === 1 ? [] : (story.sentBack?.files ?? [])),
  ];
  const paths = [...new Set(files.map((f) => f.path))];
  const finish = (status: StepReport['status'], answer: string) =>
    s.end(files, answer, options.report ? reportOf(status, answer) : undefined);
  if (kind === 'review') {
    s.say('I’ll read the change as a whole first, then each file against the brief.');
    s.read({ ...story, search: undefined }, paths);
    if (sentBack) return finish('failed', `**One thing to change.** ${sentBack.problem}`);
    return finish(
      'success',
      'The change does what the brief asks, the failure path has a test, and I found no security problem. **Good to go.**',
    );
  }
  if (kind === 'test') {
    s.say('I’ll run the suite on the branch and compare it with the acceptance criteria.');
    if (story.check) s.run(story.check.command, 'Run the tests', story.check.output);
    s.tests(story);
    const { passed = 0, coverage } = story.tests ?? {};
    const covered = coverage ? `, with ${coverage}% coverage` : '';
    return finish(
      'success',
      `All ${passed} tests pass${covered}. Every point of the brief is covered.`,
    );
  }
  s.say('I’ll validate first and deploy only what the validation accepted.');
  const target = '--source-dir force-app --target-org lumen-uat';
  const parts = `${paths.length} component${paths.length === 1 ? '' : 's'}`;
  s.run(
    `sf project deploy validate ${target}`,
    'Validate against UAT',
    `Validated ${parts}, 0 errors`,
  );
  s.run(
    `sf project deploy start ${target}`,
    'Deploy to UAT',
    `Status: Succeeded\nDeployed ${parts}`,
  );
  return finish('success', `Deployed ${parts} to the UAT sandbox. Production is unchanged.`);
}

/** The event script for one run. */
export function scenario(input: ScenarioInput, options: ScenarioOptions = {}): DemoStep[] {
  const story = storyFor(input.prompt);
  const s = new Script(input);
  s.start();
  const step = stepOf(input.prompt);
  if (step) return checkStep(s, step, story, options);

  const files = story.files ?? [];
  if (options.round && options.round > 1 && story.sentBack) {
    const { fixed, files: more } = story.sentBack;
    s.say('The review found something I missed. I’ll fix that and leave the rest as it is.');
    s.read({ ...story, search: undefined }, [more[0]!.path]);
    s.change(more, files);
    if (story.check) s.run(story.check.command, 'Run the tests', story.check.output);
    s.tests(story);
    return s.end([...files, ...more], fixed);
  }

  s.say(story.intro, 5000);
  const existing = files.filter((f) => f.line > 0).map((f) => f.path);
  s.read(story, [...new Set([...(story.reads ?? []), ...existing])]);
  s.say(story.found);
  if (options.plan && story.plan) {
    s.platform('add_deliverable', { name: 'plan.md', title: 'Plan', content: story.plan });
    return s.end([], story.answer);
  }
  s.usage(0.4);
  s.change(files);
  if (options.fail && story.check && files.length) {
    s.run(story.check.command, 'Run the checks', 'Error: connect ECONNREFUSED 127.0.0.1:5432');
    s.say(
      'The test database does not answer, and a second try changed nothing. I stop here: without the tests I can’t say that this works.',
    );
    return s.failed(files, 'The test database does not answer (simulated)');
  }
  if (story.check) s.run(story.check.command, 'Run the checks', story.check.output);
  s.tests(story);
  if (options.approval && files.length) {
    const deploy = input.path.includes('salesforce');
    s.add(3000, 'approval', {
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
  if (story.deliverable) s.platform('add_deliverable', story.deliverable);
  if (story.comment) s.platform('comment', { text: story.comment });
  if (story.note) s.platform('suggest_note', { text: story.note });
  return s.end(files, story.answer);
}
