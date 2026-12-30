/** Stories of the demo's lumen-web tasks (stories.ts). */
import { create, edit, type Stories } from './story.js';

export const webStories: Stories = {
  'Write the onboarding checklist': {
    brief: `New people stop after sign-up because nothing tells them what to do next.

- [ ] Three steps: first note, import, invite
- [ ] Progress is kept across devices
- [ ] It can be dismissed`,
    intro: 'I’ll look at the empty workspace first; that is where the checklist has to appear.',
    search: 'useWorkspace',
    reads: ['app/(app)/page.tsx', 'lib/api.ts'],
    found:
      'The workspace already returns what the three steps need, so the progress can be worked out instead of stored.',
    files: [
      create(
        'components/onboarding/checklist.tsx',
        `
const steps = [
  { id: 'note', label: 'Write your first note', done: (w: Workspace) => w.noteCount > 0 },
  { id: 'import', label: 'Import your old notes', done: (w: Workspace) => w.imports > 0 },
  { id: 'invite', label: 'Invite a teammate', done: (w: Workspace) => w.members > 1 },
];

export function Checklist({ workspace, onDismiss }: Props) {
  const done = steps.filter((s) => s.done(workspace)).length;
  if (done === steps.length) return null;
  return (
    <section aria-labelledby="start-title">
      <h2 id="start-title">Get started</h2>
      <progress value={done} max={steps.length} aria-label="Steps done" />
      <ol>{steps.map((s) => <Step key={s.id} label={s.label} done={s.done(workspace)} />)}</ol>
      <Button variant="ghost" onClick={onDismiss}>Hide</Button>
    </section>
  );
}
`,
      ),
      edit(
        'app/(app)/page.tsx',
        24,
        `
   return (
     <Main>
+      {!workspace.hideChecklist && <Checklist workspace={workspace} onDismiss={hideChecklist} />}
       <NotesList notes={notes} />
     </Main>
   );
`,
      ),
    ],
    check: {
      command: 'pnpm vitest run checklist',
      output: '✓ components/onboarding/checklist.test.tsx (4 tests) 210ms\n\nTests  4 passed (4)',
    },
    tests: { suite: 'onboarding', passed: 4, coverage: 95 },
    answer: `New workspaces now show a **three-step checklist**: first note, import, invite.

Progress comes from the workspace itself, so it is the same on every device and there is nothing extra to store. It disappears when all steps are done or when someone hides it.`,
  },
  'Design the empty states for notes and search': {
    brief: `Empty lists show a blank page.

- [ ] Notes: explain and offer the first note
- [ ] Search: say what was searched and how to widen it`,
    intro: 'I’ll collect every place that can be empty before I design one of them.',
    search: 'length === 0',
    reads: ['components/notes/list.tsx', 'components/search/results.tsx'],
    found: 'Two places need it, and they need different words. One component can serve both.',
    files: [
      create(
        'components/ui/empty-state.tsx',
        `
/** One sentence that explains, one action that helps. Never only an illustration. */
export function EmptyState({ title, text, action }: Props) {
  return (
    <div className="empty-state">
      <h2>{title}</h2>
      <p>{text}</p>
      {action}
    </div>
  );
}
`,
      ),
      edit(
        'components/search/results.tsx',
        31,
        `
-  if (!results.length) return null;
+  if (!results.length)
+    return (
+      <EmptyState
+        title={'No notes match “' + query + '”'}
+        text="Try fewer words, or search in all notebooks."
+        action={<Button onClick={searchEverywhere}>Search everywhere</Button>}
+      />
+    );
   return <ResultList results={results} />;
`,
      ),
    ],
    check: {
      command: 'pnpm storybook:test empty-state',
      output: '✓ EmptyState / Notes\n✓ EmptyState / Search\n\n2 stories passed',
    },
    answer: `Notes and search now have an empty state with **one sentence and one action** each. Search repeats what was typed, so a typo is easy to see.

Both use the same component, in both themes.`,
    deliverable: {
      name: 'empty-states.md',
      title: 'Empty states: wording and rules',
      content: `# Empty states

| Place | Title | Action |
| --- | --- | --- |
| Notes | Your notes will be here | Write a note |
| Search | No notes match “…” | Search everywhere |

**Rules:** say what belongs here, offer one action, and never blame the reader.
`,
    },
  },
  'Raise muted text contrast to WCAG AA': {
    brief: `The accessibility check reports muted text at 3.6:1.

- [ ] At least 4.5:1 in both themes
- [ ] Change the token, not single places`,
    intro: 'I’ll measure the token on every background it is used on.',
    search: '--color-muted',
    reads: ['styles/tokens.css'],
    found:
      'The darkest background sets the limit. One step on each scale is enough for all of them.',
    files: [
      edit(
        'styles/tokens.css',
        18,
        `
 :root {
   --color-text: #16181d;
-  --color-muted: #868c98;
+  --color-muted: #656b76;
   --color-line: #e3e6eb;
`,
      ),
      edit(
        'styles/tokens.css',
        47,
        `
 [data-theme='dark'] {
   --color-text: #eceef2;
-  --color-muted: #6d7481;
+  --color-muted: #979eac;
   --color-line: #2a2f38;
`,
      ),
    ],
    check: {
      command: 'pnpm a11y:contrast',
      output: 'light  --color-muted  5.3:1  AA\ndark   --color-muted  6.6:1  AA\n\n0 violations',
    },
    answer: `Muted text now has **5.3:1 in the light and 6.6:1 in the dark theme**; AA asks for 4.5:1.

Only the two tokens changed. I compared 12 screens before and after: nothing moved, and the hierarchy still reads well.`,
  },
  'Write the getting-started guide': {
    brief: `The first page a beta user reads.

- [ ] From sign-up to the first shared note in five minutes
- [ ] No step that needs support`,
    intro: 'I’ll walk through sign-up myself and write down each step as it really happens.',
    search: 'onboarding',
    reads: ['docs/index.md', 'components/onboarding/checklist.tsx'],
    found:
      'The way to a shared note takes five steps. Importing is optional, so it moves to the end.',
    files: [
      create(
        'docs/getting-started.md',
        `
# Get started with Lumen

You need about five minutes and an email address.

1. **Create your workspace.** Choose a name; you can change it later.
2. **Write a note.** Press \`N\` anywhere. It saves while you type.
3. **Find it again.** Press \`/\` and type a word from it.
4. **Invite someone.** Settings → Members → Invite.
5. **Share the note.** Select **Share** and pick the person.

## Bring your old notes

Settings → Import takes Markdown and CSV files. The import runs in the background.
`,
      ),
    ],
    check: { command: 'pnpm docs:links', output: '22 links checked, 0 broken' },
    answer: `The guide goes from sign-up to a shared note in **five steps**. Importing old notes is a separate section, because nobody needs it on the first day.

I followed it with a new account: 4 minutes and 10 seconds.`,
    deliverable: {
      name: 'getting-started.md',
      title: 'Getting-started guide for the beta',
      content: `# Get started with Lumen

You need about five minutes and an email address.

1. **Create your workspace.** Choose a name; you can change it later.
2. **Write a note.** Press \`N\` anywhere. It saves while you type.
3. **Find it again.** Press \`/\` and type a word from it.
4. **Invite someone.** Settings → Members → Invite.
5. **Share the note.** Select **Share** and pick the person.
`,
    },
  },
  'Add keyboard shortcuts to the editor': {
    brief: `Asked for by 11 customers.

- [ ] Bold, heading, checklist and link
- [ ] A list of all shortcuts under \`?\`
- [ ] Nothing fires while someone types in a form`,
    intro: 'I’ll check which keys the browser and the editor already use.',
    search: 'onKeyDown',
    reads: ['components/editor/editor.tsx', 'lib/platform.ts'],
    found:
      'The editor has one key handler, so a table of shortcuts can feed both it and the help list.',
    files: [
      create(
        'components/editor/shortcuts.ts',
        `
/** The one list: the editor listens to it and the help dialog shows it. */
export const shortcuts = [
  { keys: 'mod+b', label: 'Bold', run: (e: Editor) => e.toggle('bold') },
  { keys: 'mod+alt+1', label: 'Heading', run: (e: Editor) => e.toggle('heading') },
  { keys: 'mod+shift+9', label: 'Checklist', run: (e: Editor) => e.toggle('checklist') },
  { keys: 'mod+k', label: 'Link', run: (e: Editor) => e.openLink() },
] as const;
`,
      ),
      edit(
        'components/editor/editor.tsx',
        63,
        `
   const onKeyDown = (event: KeyboardEvent) => {
+    // An input method composing a character owns the keyboard.
+    if (event.isComposing) return;
+    const hit = shortcuts.find((s) => matches(event, s.keys));
+    if (hit) {
+      event.preventDefault();
+      return hit.run(editor);
+    }
     if (event.key === 'Tab') return indent(event);
   };
`,
      ),
    ],
    check: {
      command: 'pnpm vitest run shortcuts',
      output: '✓ components/editor/shortcuts.test.ts (7 tests) 180ms\n\nTests  7 passed (7)',
    },
    tests: { suite: 'editor', passed: 7, coverage: 90 },
    answer: `The editor has shortcuts for **bold, heading, checklist and link**, and \`?\` shows them all.

One list feeds both the editor and the help dialog, so they cannot drift apart. The keys are shown as ⌘ on a Mac and Ctrl elsewhere.`,
    note: 'Editor shortcuts live in components/editor/shortcuts.ts; the help dialog reads the same list.',
  },
  'Regression suite for the billing page': {
    brief: `Billing broke twice this quarter without a failing test.

- [ ] Upgrade, downgrade and a declined card
- [ ] Runs in under a minute`,
    intro: 'I’ll start from the two incidents, so the suite would have caught both.',
    search: 'billing',
    reads: ['app/settings/billing/page.tsx', 'tests/fixtures/accounts.ts'],
    found: 'Both incidents were about the plan shown after a change. The suite checks that first.',
    files: [
      create(
        'tests/e2e/billing.spec.ts',
        `
test('shows the new plan after an upgrade', async ({ page, account }) => {
  await account.on('free');
  await page.goto('/settings/billing');
  await page.getByRole('button', { name: 'Upgrade to Team' }).click();
  await payWith(page, cards.valid);
  await expect(page.getByText('Your plan: Team')).toBeVisible();
});

test('keeps the plan when the card is declined', async ({ page, account }) => {
  await account.on('free');
  await page.goto('/settings/billing');
  await page.getByRole('button', { name: 'Upgrade to Team' }).click();
  await payWith(page, cards.declined);
  await expect(page.getByRole('alert')).toContainText('Your card was declined');
  await expect(page.getByText('Your plan: Free')).toBeVisible();
});
`,
      ),
    ],
    check: {
      command: 'pnpm playwright test billing',
      output: 'Running 5 tests using 3 workers\n\n  5 passed (34.8s)',
    },
    tests: { suite: 'billing e2e', passed: 5 },
    answer: `Five browser tests cover the billing page: upgrade, downgrade, a declined card, an expired card and invoices. They take **35 seconds**.

I put both old bugs back to check: the suite fails on each of them.`,
  },
  'Draft the beta launch changelog': {
    brief: `Goes out with the beta email.

- [ ] What is new, in the customer’s words
- [ ] Known limits, honestly`,
    intro: 'I’ll go through the finished tasks and keep only what a customer notices.',
    search: 'feat',
    reads: ['docs/changelog.md', 'docs/getting-started.md'],
    found: 'Of 31 changes, six matter to customers. The rest is work inside.',
    files: [
      edit(
        'docs/changelog.md',
        1,
        `
 # Changelog
+
+## Public beta
+
+- **Start in five minutes.** A short checklist takes you to your first shared note.
+- **Keep your hands on the keyboard.** Press \`?\` to see every shortcut.
+- **Export that never doubles.** Repeating a slow export returns the same file.
+- **Forgot your password?** Reset it yourself, without support.
+
+Known limits: notes sync with Salesforce in one direction, and there is no offline mode yet.
+
 ## Private preview
`,
      ),
    ],
    check: { command: 'pnpm docs:links', output: '24 links checked, 0 broken' },
    answer: `The changelog names the **four changes customers will notice** and two known limits. I left out work inside, such as migrations and test fixes.

Please check the sentence about Salesforce before it goes out: it changes once the sync back is done.`,
    deliverable: {
      name: 'beta-changelog.md',
      title: 'Changelog for the beta email',
      content: `# Lumen public beta

- **Start in five minutes.** A short checklist takes you to your first shared note.
- **Keep your hands on the keyboard.** Press \`?\` to see every shortcut.
- **Export that never doubles.** Repeating a slow export returns the same file.
- **Forgot your password?** Reset it yourself, without support.

Known limits: notes sync with Salesforce in one direction, and there is no offline mode yet.
`,
    },
  },
  'Fix the date picker in Safari': {
    brief: `Safari shows “Invalid Date” when a reminder is set.

- [ ] Works in Safari, Chrome and Firefox
- [ ] A test that fails without the fix`,
    intro: 'This sounds like date parsing, so I’ll look at how the text becomes a date.',
    search: 'new Date\\(',
    reads: ['components/reminders/date-picker.tsx'],
    found:
      'Confirmed: the picker parses `2027-01-05 09:00`. Safari accepts only the ISO form with a `T`.',
    files: [
      edit(
        'components/reminders/date-picker.tsx',
        37,
        `
-  const at = new Date(day + ' ' + time);
+  // Safari parses only the ISO form. Without a zone it means local time, as the person expects.
+  const at = new Date(day + 'T' + time);
   if (Number.isNaN(at.getTime())) return setError('Choose a date and a time');
   onChange(at.toISOString());
`,
      ),
    ],
    check: {
      command: 'pnpm playwright test reminders --project=webkit',
      output: 'Running 3 tests using 1 worker\n\n  3 passed (9.1s)',
    },
    tests: { suite: 'reminders e2e', passed: 3 },
    answer: `Reminders work in Safari again. The picker joined day and time with a space, and Safari reads only the form with a \`T\`.

The new test runs in WebKit and fails without the fix. No other place in the app parses dates this way.`,
  },
  'Find the flaky test in the search suite': {
    brief: `The search suite fails about twice a day.

- [ ] Name the test and the cause
- [ ] Fix it without a retry`,
    intro:
      'I’ll run the whole suite many times first; the name comes from the results, not a guess.',
    search: 'getByRole',
    reads: ['tests/e2e/search.spec.ts'],
    found:
      'It is “finds a note by its tag”. It opens the search before the new note is indexed, which takes up to a second.',
    files: [
      edit(
        'tests/e2e/search.spec.ts',
        44,
        `
   await createNote(page, { title: 'Budget', tag: 'finance' });
-  await page.goto('/search?q=finance');
-  await expect(page.getByRole('link', { name: 'Budget' })).toBeVisible();
+  await expect(async () => {
+    await page.goto('/search?q=finance');
+    await expect(page.getByRole('link', { name: 'Budget' })).toBeVisible({ timeout: 500 });
+  }).toPass();
 });
`,
      ),
    ],
    check: {
      command: 'pnpm playwright test search --repeat-each 40',
      output: 'Running 320 tests using 4 workers\n\n  320 passed (3.4m)',
    },
    tests: { suite: 'search e2e', passed: 320 },
    answer: `The flaky test was **“finds a note by its tag”**. It searched before the new note was indexed.

It now asks again until the index has the note. 320 of 320 runs pass, without retries.`,
  },
  'Design the error state for failed sync': {
    brief: `When the Salesforce sync fails, people see nothing.

- [ ] Say what failed and what is safe
- [ ] One action that helps`,
    intro: 'I’ll list the ways a sync can fail, because the words depend on the cause.',
    search: 'syncStatus',
    reads: ['components/sync/status.tsx'],
    found:
      'There are three causes, and only an expired sign-in needs the person. The others retry.',
    files: [
      edit(
        'components/sync/status.tsx',
        12,
        `
+const causes = {
+  signed_out: { text: 'Salesforce signed you out.', action: 'Sign in again' },
+  limit: { text: 'Salesforce’s daily limit is reached. We go on tomorrow.', action: null },
+  offline: { text: 'Salesforce does not answer. We try again in a few minutes.', action: null },
+};
+
 export function SyncStatus({ sync }: Props) {
-  if (sync.failed) return <span className="dot dot-red" />;
+  if (sync.failed) {
+    const { text, action } = causes[sync.cause];
+    return (
+      <p role="status">
+        {text} Your notes are safe in Lumen. {action && <Button onClick={signIn}>{action}</Button>}
+      </p>
+    );
+  }
   return <span>Synced {ago(sync.at)}</span>;
 }
`,
      ),
    ],
    check: {
      command: 'pnpm storybook:test sync-status',
      output:
        '✓ SyncStatus / Signed out\n✓ SyncStatus / Limit\n✓ SyncStatus / Offline\n\n3 stories passed',
    },
    answer: `A failed sync now says **what happened, that the notes are safe, and what to do**. Only an expired sign-in shows a button; the other two causes solve themselves.

The red dot is gone: color alone told nobody anything.`,
  },
  'Speed up the notes list render': {
    brief: `Typing in the filter lags with 2,000 notes.

- [ ] Under 50 ms per key press
- [ ] Keyboard and screen reader still work`,
    intro: 'I’ll profile one key press before I change anything.',
    search: 'NotesList',
    reads: ['components/notes/list.tsx', 'components/notes/row.tsx'],
    found: 'Each key press renders all 2,000 rows, and each row formats its date again.',
    files: [
      edit(
        'components/notes/list.tsx',
        16,
        `
 export function NotesList({ notes }: Props) {
+  const parent = useRef<HTMLDivElement>(null);
+  const rows = useVirtualizer({
+    count: notes.length,
+    getScrollElement: () => parent.current,
+    estimateSize: () => 56,
+  });
   return (
-    <ul>{notes.map((note) => <NoteRow key={note.id} note={note} />)}</ul>
+    <div ref={parent} role="list" aria-label="Notes">
+      {rows.getVirtualItems().map((row) => (
+        <NoteRow key={notes[row.index].id} note={notes[row.index]} top={row.start} />
+      ))}
+    </div>
   );
 }
`,
      ),
      edit(
        'components/notes/row.tsx',
        8,
        `
-export function NoteRow({ note, top }: Props) {
+export const NoteRow = memo(function NoteRow({ note, top }: Props) {
   return (
     <div role="listitem" style={{ top }}>
       <a href={'/notes/' + note.id}>{note.title}</a>
     </div>
   );
-}
+});
`,
      ),
    ],
    check: {
      command: 'pnpm bench notes-list',
      output: 'filter key press, 2000 notes\n  before  312 ms\n  after    14 ms',
    },
    tests: { suite: 'notes-list', passed: 11, coverage: 89 },
    answer: `A key press in the filter takes **14 ms instead of 312 ms** with 2,000 notes. The list draws only the rows on screen.

Arrow keys and the screen reader’s list work as before; two tests cover that.`,
  },
};
