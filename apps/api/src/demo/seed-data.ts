/**
 * The public demo's fictional company: Lumen, a small team shipping a notes app with a Salesforce
 * connector. Names, projects and tasks are invented; none of it refers to a real repository.
 */
import { WORK_PROMPT, type Target, type TaskPriority, type WorkflowStep } from '@crewfloor/shared';

export const demoConnections = [
  {
    key: 'anthropic',
    name: 'Anthropic (team key)',
    kind: 'anthropic_key',
    credentialRef: 'ANTHROPIC_API_KEY',
  },
  { key: 'codex', name: 'Codex sign-in', kind: 'codex_local_login', credentialRef: null },
] as const;

export const demoProjects = [
  { key: 'web', name: 'lumen-web', path: '/demo/lumen-web' },
  { key: 'api', name: 'lumen-api', path: '/demo/lumen-api' },
  { key: 'sf', name: 'lumen-salesforce', path: '/demo/lumen-salesforce' },
] as const;
export type ProjectKey = (typeof demoProjects)[number]['key'];

export const demoDepartments = ['Engineering', 'QA', 'Code Review', 'Product', 'Support'] as const;

export interface DemoAgent {
  key: string;
  name: string;
  role: string;
  department: (typeof demoDepartments)[number];
  reportsTo: string | null;
  runtime: 'claude' | 'codex';
  model: string;
  effort: string;
  color: string;
  instructions: string;
}
export const demoAgents: DemoAgent[] = [
  {
    key: 'ada',
    name: 'Ada',
    role: 'Tech lead',
    department: 'Engineering',
    reportsTo: null,
    runtime: 'claude',
    model: 'claude-opus-5-5',
    effort: 'high',
    color: 'teal',
    instructions:
      'Break goals into tasks, keep the architecture simple and review risky changes first.',
  },
  {
    key: 'linus',
    name: 'Linus',
    role: 'Backend developer',
    department: 'Engineering',
    reportsTo: 'ada',
    runtime: 'codex',
    model: 'gpt-6.2-sol',
    effort: 'medium',
    color: 'blue',
    instructions: 'Own lumen-api. Every endpoint change ships with an integration test.',
  },
  {
    key: 'grace',
    name: 'Grace',
    role: 'Frontend developer',
    department: 'Engineering',
    reportsTo: 'ada',
    runtime: 'claude',
    model: 'claude-sonnet-5-5',
    effort: 'medium',
    color: 'violet',
    instructions: 'Own lumen-web. Accessible by default; follow the design tokens.',
  },
  {
    key: 'hedy',
    name: 'Hedy',
    role: 'Salesforce developer',
    department: 'Engineering',
    reportsTo: 'ada',
    runtime: 'claude',
    model: 'claude-sonnet-5-5',
    effort: 'high',
    color: 'amber',
    instructions:
      'Own lumen-salesforce. Bulk-safe Apex, 90%+ coverage, never deploy to production.',
  },
  {
    key: 'margaret',
    name: 'Margaret',
    role: 'QA engineer',
    department: 'QA',
    reportsTo: 'ada',
    runtime: 'claude',
    model: 'claude-sonnet-5-5',
    effort: 'medium',
    color: 'green',
    instructions: 'Hunt flaky tests and missing cases. Never skip a test to get green.',
  },
  {
    key: 'alan',
    name: 'Alan',
    role: 'Code reviewer',
    department: 'Code Review',
    reportsTo: 'ada',
    runtime: 'claude',
    model: 'claude-opus-5-5',
    effort: 'high',
    color: 'slate',
    instructions: 'Review pull requests for correctness and security. Findings first, praise last.',
  },
  {
    key: 'nadia',
    name: 'Nadia',
    role: 'Product manager',
    department: 'Product',
    reportsTo: null,
    runtime: 'claude',
    model: 'claude-sonnet-5-5',
    effort: 'medium',
    color: 'rose',
    instructions: 'Write clear briefs with acceptance criteria. Keep the roadmap honest.',
  },
  {
    key: 'joan',
    name: 'Joan',
    role: 'Designer',
    department: 'Product',
    reportsTo: 'nadia',
    runtime: 'claude',
    model: 'claude-sonnet-5-5',
    effort: 'medium',
    color: 'pink',
    instructions: 'Design states, not screens: empty, loading, error and success.',
  },
  {
    key: 'kay',
    name: 'Kay',
    role: 'Docs writer',
    department: 'Product',
    reportsTo: 'nadia',
    runtime: 'claude',
    model: 'claude-haiku-5-5',
    effort: 'low',
    color: 'cyan',
    instructions: 'Short sentences, one example per endpoint, every link checked.',
  },
  {
    key: 'rosa',
    name: 'Rosa',
    role: 'Support triage',
    department: 'Support',
    reportsTo: 'nadia',
    runtime: 'claude',
    model: 'claude-haiku-5-5',
    effort: 'low',
    color: 'orange',
    instructions: 'Answer with macros where they fit; file real bugs with steps to reproduce.',
  },
];

export const demoGoals = [
  {
    key: 'beta',
    project: 'web',
    title: 'Launch the public beta',
    description: 'Everything a first outside user needs: sign-in, onboarding, export and docs.',
    days: 21,
  },
  {
    key: 'sf',
    project: 'sf',
    title: 'Ship the Salesforce connector v1',
    description: 'Notes sync both ways with Contacts and Accounts; listed as an unmanaged package.',
    days: 35,
  },
  {
    key: 'support',
    project: 'web',
    title: 'Cut support response time in half',
    description: 'Median first response under 2 hours by the end of the quarter.',
    days: 60,
  },
] as const;

/** The first words of a workflow step's prompt say which part of the story its run plays. */
export const stepPrompts = {
  review: 'Review the change for {{task.title}}. Look for bugs, missing tests and security.',
  test: 'Test the change for {{task.title}}. Run the suite and report the results.',
  deploy: 'Deploy the change for {{task.title}} to the UAT sandbox.',
} as const;
export type DemoStepKind = keyof typeof stepPrompts;

export const demoWorkflows = [
  { key: 'api', name: 'Build and check', project: 'api' },
  { key: 'sf', name: 'Salesforce change to UAT', project: 'sf' },
] as const;

/** The steps, with agents by their ids. */
export function workflowSteps(
  key: (typeof demoWorkflows)[number]['key'],
  agentId: (key: string) => string,
): Omit<WorkflowStep, 'approvalBefore'>[] {
  const report = (success: Target, failed: Target) => ({ on_outcome: { success, failed } });
  if (key === 'api')
    return [
      {
        name: 'Develop',
        targetKind: 'agent',
        target: agentId('linus'),
        promptTemplate: WORK_PROMPT,
        transition: { on_complete: { step: 'Checks' } },
      },
      {
        name: 'Checks',
        targetKind: 'parallel',
        target: 'parallel',
        promptTemplate: '',
        branches: [
          {
            name: 'Review',
            targetKind: 'agent',
            target: agentId('alan'),
            promptTemplate: stepPrompts.review,
          },
          {
            name: 'Test',
            targetKind: 'agent',
            target: agentId('margaret'),
            promptTemplate: stepPrompts.test,
          },
        ],
        transition: report({ end: true }, { back: 'Develop' }),
      },
    ];
  return [
    {
      name: 'Build',
      targetKind: 'agent',
      target: agentId('hedy'),
      promptTemplate: WORK_PROMPT,
      transition: { on_complete: { step: 'Test' } },
    },
    {
      name: 'Test',
      targetKind: 'agent',
      target: agentId('margaret'),
      promptTemplate: stepPrompts.test,
      transition: {
        ...report({ step: 'Deploy to UAT' }, { back: 'Build' }),
        require_tests: { min_coverage: 90 },
      },
    },
    {
      name: 'Deploy to UAT',
      targetKind: 'agent',
      target: agentId('hedy'),
      promptTemplate: stepPrompts.deploy,
      transition: { on_complete: { end: true } },
    },
  ];
}

/** Notes the agents already keep for a project. */
export const demoNotes: { agent: string; project: ProjectKey; text: string }[] = [
  { agent: 'linus', project: 'api', text: 'Run one test file with pnpm vitest run <file>.' },
  {
    agent: 'linus',
    project: 'api',
    text: 'Every migration has to work while the old version runs.',
  },
  { agent: 'grace', project: 'web', text: 'Colors and spacing come from styles/tokens.css only.' },
  { agent: 'hedy', project: 'sf', text: 'Queries run WITH USER_MODE; classes are with sharing.' },
  {
    agent: 'margaret',
    project: 'web',
    text: 'pnpm playwright test needs the seed from pnpm db:seed.',
  },
];

export const demoSchedules = [
  {
    name: 'Morning ticket triage',
    cron: '0 7 * * 1-5',
    agent: 'rosa',
    project: 'web',
    task: 'Triage new support tickets',
  },
  {
    name: 'Weekly dependency check',
    cron: '0 8 * * 1',
    agent: 'margaret',
    project: 'api',
    task: 'Check dependencies for security fixes',
  },
] as const;

export const demoChats = [
  {
    agent: 'hedy',
    project: 'sf',
    messages: ['How do I keep an Apex trigger within the limits?'],
  },
  {
    agent: 'ada',
    project: 'web',
    messages: [
      'What should we finish first for the public beta?',
      'What could make us miss the date?',
    ],
  },
] as const;

export interface DemoTask {
  title: string;
  agent: string;
  project: ProjectKey;
  goal: (typeof demoGoals)[number]['key'] | null;
  priority: TaskPriority;
  labels: string[];
  /** Titles of the tasks that have to be done first. */
  dependsOn?: string[];
  /** Runs through this workflow instead of one agent. */
  workflow?: (typeof demoWorkflows)[number]['key'];
  /** Its first run only plans; the plan waits for a person. */
  planFirst?: boolean;
  /** What the person behind the demo wrote on it. */
  comment?: string;
  /** Where the task sits when the demo starts: history runs finish the done and review ones. */
  start: 'done' | 'review' | 'new' | 'blocked';
}
export const demoTasks: DemoTask[] = [
  {
    title: 'Write the onboarding checklist',
    priority: 'high',
    labels: ['onboarding'],
    agent: 'grace',
    project: 'web',
    goal: 'beta',
    start: 'done',
  },
  {
    title: 'Add a password reset flow',
    priority: 'high',
    labels: ['security'],
    comment:
      'Please keep the answer the same for unknown addresses. We had a report about that once.',
    agent: 'linus',
    project: 'api',
    goal: 'beta',
    start: 'done',
  },
  {
    title: 'Design the empty states for notes and search',
    priority: 'medium',
    labels: ['design'],
    agent: 'joan',
    project: 'web',
    goal: 'beta',
    start: 'done',
  },
  {
    title: 'Fix the flaky export test',
    priority: 'medium',
    labels: ['tests'],
    agent: 'margaret',
    project: 'api',
    goal: 'beta',
    start: 'done',
  },
  {
    title: 'Publish the API reference',
    priority: 'medium',
    labels: ['docs'],
    agent: 'kay',
    project: 'api',
    goal: 'beta',
    start: 'done',
  },
  {
    title: 'Make CSV export idempotent',
    priority: 'high',
    labels: ['bug'],
    workflow: 'api',
    agent: 'linus',
    project: 'api',
    goal: 'beta',
    start: 'done',
  },
  {
    title: 'Review the export pull request',
    priority: 'medium',
    labels: ['review'],
    dependsOn: ['Make CSV export idempotent'],
    agent: 'alan',
    project: 'api',
    goal: 'beta',
    start: 'done',
  },
  {
    title: 'Bulk-safe Contact trigger handler in Apex',
    priority: 'urgent',
    labels: ['bug', 'apex'],
    workflow: 'sf',
    agent: 'hedy',
    project: 'sf',
    goal: 'sf',
    start: 'done',
  },
  {
    title: 'Triage this week’s support tickets',
    priority: 'medium',
    labels: ['support'],
    agent: 'rosa',
    project: 'web',
    goal: 'support',
    start: 'done',
  },
  {
    title: 'Raise muted text contrast to WCAG AA',
    priority: 'medium',
    labels: ['accessibility'],
    agent: 'joan',
    project: 'web',
    goal: 'beta',
    start: 'review',
  },
  {
    title: 'Lumen notes LWC on the Contact page',
    priority: 'high',
    labels: ['lwc'],
    dependsOn: ['Bulk-safe Contact trigger handler in Apex'],
    comment: 'Sales asked for the edit date next to each note. Nice to have, not for this task.',
    agent: 'hedy',
    project: 'sf',
    goal: 'sf',
    start: 'review',
  },
  {
    title: 'Rate limit the public API',
    priority: 'urgent',
    labels: ['security'],
    comment: '100 a minute is fine for everyone we know. Tell me if you see a customer above it.',
    agent: 'linus',
    project: 'api',
    goal: 'beta',
    start: 'review',
  },
  {
    title: 'Write the getting-started guide',
    priority: 'high',
    labels: ['docs'],
    dependsOn: ['Write the onboarding checklist'],
    agent: 'kay',
    project: 'web',
    goal: 'beta',
    start: 'new',
  },
  {
    title: 'Add keyboard shortcuts to the editor',
    priority: 'low',
    labels: ['feature'],
    agent: 'grace',
    project: 'web',
    goal: 'beta',
    start: 'new',
  },
  {
    title: 'Apex test coverage for LumenSyncService to 90%',
    priority: 'high',
    labels: ['apex', 'tests'],
    agent: 'margaret',
    project: 'sf',
    goal: 'sf',
    start: 'new',
  },
  {
    title: 'Sync note edits from Salesforce back to Lumen',
    priority: 'high',
    labels: ['feature', 'apex'],
    dependsOn: ['Lumen notes LWC on the Contact page'],
    planFirst: true,
    agent: 'hedy',
    project: 'sf',
    goal: 'sf',
    start: 'new',
  },
  {
    title: 'Webhook retries with exponential backoff',
    priority: 'high',
    labels: ['reliability'],
    workflow: 'api',
    comment: 'Two beta customers wait for this one.',
    agent: 'linus',
    project: 'api',
    goal: 'beta',
    start: 'new',
  },
  {
    title: 'Regression suite for the billing page',
    priority: 'medium',
    labels: ['tests'],
    agent: 'margaret',
    project: 'web',
    goal: 'beta',
    start: 'new',
  },
  {
    title: 'Review the rate limit pull request',
    priority: 'urgent',
    labels: ['review'],
    dependsOn: ['Rate limit the public API'],
    agent: 'alan',
    project: 'api',
    goal: 'beta',
    start: 'new',
  },
  {
    title: 'Draft the beta launch changelog',
    priority: 'medium',
    labels: ['docs'],
    dependsOn: ['Write the getting-started guide', 'Add keyboard shortcuts to the editor'],
    agent: 'kay',
    project: 'web',
    goal: 'beta',
    start: 'new',
  },
  {
    title: 'Group support tickets by root cause',
    priority: 'low',
    labels: ['support'],
    agent: 'rosa',
    project: 'web',
    goal: 'support',
    start: 'new',
  },
  {
    title: 'Write the brief for shared notebooks',
    priority: 'low',
    labels: ['product'],
    agent: 'nadia',
    project: 'web',
    goal: null,
    start: 'new',
  },
  {
    title: 'Plan the connector security review',
    priority: 'medium',
    labels: ['security'],
    dependsOn: ['Sync note edits from Salesforce back to Lumen'],
    agent: 'ada',
    project: 'sf',
    goal: 'sf',
    start: 'new',
  },
  {
    title: 'Wait for the legal copy for the signup page',
    priority: 'high',
    labels: ['legal'],
    comment: 'The lawyer has the draft. I’ll ask again on Thursday.',
    agent: 'nadia',
    project: 'web',
    goal: 'beta',
    start: 'blocked',
  },
];

/** Tasks the demo files later so the board never empties; picked in order, then again. */
export const demoBacklog: Omit<DemoTask, 'start'>[] = [
  {
    title: 'Fix the date picker in Safari',
    priority: 'high',
    labels: ['bug'],
    agent: 'grace',
    project: 'web',
    goal: 'beta',
  },
  {
    title: 'Paginate the notes endpoint',
    priority: 'high',
    labels: ['performance'],
    workflow: 'api',
    agent: 'linus',
    project: 'api',
    goal: 'beta',
  },
  {
    title: 'Apex batch job for nightly Account sync',
    priority: 'medium',
    labels: ['apex'],
    workflow: 'sf',
    agent: 'hedy',
    project: 'sf',
    goal: 'sf',
  },
  {
    title: 'Find the flaky test in the search suite',
    priority: 'medium',
    labels: ['tests'],
    agent: 'margaret',
    project: 'web',
    goal: 'beta',
  },
  {
    title: 'Review the pagination pull request',
    priority: 'medium',
    labels: ['review'],
    dependsOn: ['Paginate the notes endpoint'],
    agent: 'alan',
    project: 'api',
    goal: 'beta',
  },
  {
    title: 'Document the webhook events',
    priority: 'low',
    labels: ['docs'],
    agent: 'kay',
    project: 'api',
    goal: 'beta',
  },
  {
    title: 'Design the error state for failed sync',
    priority: 'medium',
    labels: ['design'],
    agent: 'joan',
    project: 'web',
    goal: 'sf',
  },
  {
    title: 'Triage new support tickets',
    priority: 'medium',
    labels: ['support'],
    agent: 'rosa',
    project: 'web',
    goal: 'support',
  },
  {
    title: 'Add SOQL query limits guard to the sync service',
    priority: 'high',
    labels: ['apex', 'reliability'],
    workflow: 'sf',
    agent: 'hedy',
    project: 'sf',
    goal: 'sf',
  },
  {
    title: 'Speed up the notes list render',
    priority: 'medium',
    labels: ['performance'],
    agent: 'grace',
    project: 'web',
    goal: 'beta',
  },
];
