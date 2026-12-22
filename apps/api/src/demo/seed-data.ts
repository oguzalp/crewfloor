/**
 * The public demo's fictional company: Lumen, a small team shipping a notes app with a Salesforce
 * connector. Names, projects and tasks are invented; none of it refers to a real repository.
 */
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

export interface DemoTask {
  title: string;
  agent: string;
  project: ProjectKey;
  goal: (typeof demoGoals)[number]['key'] | null;
  /** Where the task sits when the demo starts: history runs finish the done and review ones. */
  start: 'done' | 'review' | 'new' | 'blocked';
}
export const demoTasks: DemoTask[] = [
  {
    title: 'Write the onboarding checklist',
    agent: 'grace',
    project: 'web',
    goal: 'beta',
    start: 'done',
  },
  {
    title: 'Add a password reset flow',
    agent: 'linus',
    project: 'api',
    goal: 'beta',
    start: 'done',
  },
  {
    title: 'Design the empty states for notes and search',
    agent: 'joan',
    project: 'web',
    goal: 'beta',
    start: 'done',
  },
  {
    title: 'Fix the flaky export test',
    agent: 'margaret',
    project: 'api',
    goal: 'beta',
    start: 'done',
  },
  {
    title: 'Publish the API reference',
    agent: 'kay',
    project: 'api',
    goal: 'beta',
    start: 'done',
  },
  {
    title: 'Make CSV export idempotent',
    agent: 'linus',
    project: 'api',
    goal: 'beta',
    start: 'done',
  },
  {
    title: 'Review the export pull request',
    agent: 'alan',
    project: 'api',
    goal: 'beta',
    start: 'done',
  },
  {
    title: 'Bulk-safe Contact trigger handler in Apex',
    agent: 'hedy',
    project: 'sf',
    goal: 'sf',
    start: 'done',
  },
  {
    title: 'Triage this week’s support tickets',
    agent: 'rosa',
    project: 'web',
    goal: 'support',
    start: 'done',
  },
  {
    title: 'Raise muted text contrast to WCAG AA',
    agent: 'joan',
    project: 'web',
    goal: 'beta',
    start: 'review',
  },
  {
    title: 'Lumen notes LWC on the Contact page',
    agent: 'hedy',
    project: 'sf',
    goal: 'sf',
    start: 'review',
  },
  {
    title: 'Rate limit the public API',
    agent: 'linus',
    project: 'api',
    goal: 'beta',
    start: 'review',
  },
  {
    title: 'Write the getting-started guide',
    agent: 'kay',
    project: 'web',
    goal: 'beta',
    start: 'new',
  },
  {
    title: 'Add keyboard shortcuts to the editor',
    agent: 'grace',
    project: 'web',
    goal: 'beta',
    start: 'new',
  },
  {
    title: 'Apex test coverage for LumenSyncService to 90%',
    agent: 'margaret',
    project: 'sf',
    goal: 'sf',
    start: 'new',
  },
  {
    title: 'Sync note edits from Salesforce back to Lumen',
    agent: 'hedy',
    project: 'sf',
    goal: 'sf',
    start: 'new',
  },
  {
    title: 'Webhook retries with exponential backoff',
    agent: 'linus',
    project: 'api',
    goal: 'beta',
    start: 'new',
  },
  {
    title: 'Regression suite for the billing page',
    agent: 'margaret',
    project: 'web',
    goal: 'beta',
    start: 'new',
  },
  {
    title: 'Review the rate limit pull request',
    agent: 'alan',
    project: 'api',
    goal: 'beta',
    start: 'new',
  },
  {
    title: 'Draft the beta launch changelog',
    agent: 'kay',
    project: 'web',
    goal: 'beta',
    start: 'new',
  },
  {
    title: 'Group support tickets by root cause',
    agent: 'rosa',
    project: 'web',
    goal: 'support',
    start: 'new',
  },
  {
    title: 'Write the brief for shared notebooks',
    agent: 'nadia',
    project: 'web',
    goal: null,
    start: 'new',
  },
  {
    title: 'Plan the connector security review',
    agent: 'ada',
    project: 'sf',
    goal: 'sf',
    start: 'new',
  },
  {
    title: 'Wait for the legal copy for the signup page',
    agent: 'nadia',
    project: 'web',
    goal: 'beta',
    start: 'blocked',
  },
];

/** Tasks the demo files later so the board never empties; picked in order, then again. */
export const demoBacklog: Omit<DemoTask, 'start'>[] = [
  { title: 'Fix the date picker in Safari', agent: 'grace', project: 'web', goal: 'beta' },
  { title: 'Paginate the notes endpoint', agent: 'linus', project: 'api', goal: 'beta' },
  {
    title: 'Apex batch job for nightly Account sync',
    agent: 'hedy',
    project: 'sf',
    goal: 'sf',
  },
  {
    title: 'Find the flaky test in the search suite',
    agent: 'margaret',
    project: 'web',
    goal: 'beta',
  },
  {
    title: 'Review the pagination pull request',
    agent: 'alan',
    project: 'api',
    goal: 'beta',
  },
  {
    title: 'Document the webhook events',
    agent: 'kay',
    project: 'api',
    goal: 'beta',
  },
  {
    title: 'Design the error state for failed sync',
    agent: 'joan',
    project: 'web',
    goal: 'sf',
  },
  {
    title: 'Triage new support tickets',
    agent: 'rosa',
    project: 'web',
    goal: 'support',
  },
  {
    title: 'Add SOQL query limits guard to the sync service',
    agent: 'hedy',
    project: 'sf',
    goal: 'sf',
  },
  { title: 'Speed up the notes list render', agent: 'grace', project: 'web', goal: 'beta' },
];

export const taskBrief = () =>
  'Acceptance criteria:\n\n- [ ] Behaviour matches the brief\n- [ ] Tests cover the change, including the failure path\n- [ ] Docs updated where users notice the change\n';
