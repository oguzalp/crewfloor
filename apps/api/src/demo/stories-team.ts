/** Stories of the demo's support and product tasks, its schedules and its chats (stories.ts). */
import { edit, type Stories } from './story.js';

export const teamStories: Stories = {
  'Triage this week’s support tickets': {
    brief: `Every Friday.

- [ ] Answer what a macro covers
- [ ] File bugs with steps
- [ ] Say what grew`,
    intro: 'I’ll sort the tickets by what they need: an answer, a fix or a decision.',
    reads: ['support/macros/export-failed.md', 'support/triage.md'],
    found: 'Most are about exports, and the macro answers them. Three are real bugs.',
    check: {
      command: 'lumen tickets list --week --status new',
      output: '14 new tickets\n  export    6\n  sign-in   4\n  billing   2\n  other     2',
    },
    answer: `**14 tickets:** 9 answered with a macro, 3 filed as bugs, 2 handed to billing.

- Exports grew from 2 to 6. All of them are the double email that the idempotent export fixes.
- The three bugs have steps to reproduce.
- Nobody waited longer than four hours.`,
    deliverable: {
      name: 'support-week.md',
      title: 'Support report of the week',
      content: `# Support this week

| Topic | Tickets | Last week |
| --- | --- | --- |
| Export | 6 | 2 |
| Sign-in | 4 | 5 |
| Billing | 2 | 1 |
| Other | 2 | 3 |

**What grew:** exports, because of the double email. The fix is done.
`,
    },
  },
  'Triage new support tickets': {
    brief: `Every weekday morning.

- [ ] Answer what a macro covers
- [ ] File bugs with steps to reproduce`,
    intro: 'Good morning. I’ll start with the tickets that have waited longest.',
    reads: ['support/triage.md'],
    found: 'Five new tickets came in overnight. Four of them have a macro.',
    check: {
      command: 'lumen tickets list --status new',
      output: '5 new tickets\n  sign-in   2\n  export    2\n  sync      1',
    },
    answer: `**5 new tickets:** 4 answered with a macro, 1 filed as a bug.

The bug: a note with an emoji in its title does not reach Salesforce. Steps to reproduce are in the ticket.`,
  },
  'Group support tickets by root cause': {
    brief: `We answer the same questions again and again.

- [ ] The five most common causes of the last 30 days
- [ ] One change each that would stop them`,
    intro: 'I’ll group by cause, not by the words people use. Those two rarely match.',
    reads: ['support/triage.md'],
    found: 'Two causes make up more than half of all tickets.',
    check: {
      command: 'lumen tickets export --days 30 --format csv',
      output: '112 tickets written to tickets-30d.csv',
    },
    answer: `**Two causes make up 56% of 112 tickets:** exports that seem to hang, and reset emails that land in spam.

For each of the five causes the report names one change that would stop it. The first is a progress bar for exports.`,
    deliverable: {
      name: 'root-causes.md',
      title: 'Support tickets by root cause, 30 days',
      content: `# Why people write to us

| Cause | Tickets | What would stop it |
| --- | --- | --- |
| Exports seem to hang | 38 | A progress bar |
| Reset email in spam | 25 | Send from our own domain |
| Invite link expired | 17 | Valid for 7 days instead of 1 |
| Plan unclear after an upgrade | 12 | Show the new plan at once |
| Other | 20 | |
`,
    },
  },
  'Write the brief for shared notebooks': {
    brief: `The most requested feature of the preview.

- [ ] The problem in the customers’ words
- [ ] What is in, what is out
- [ ] How we know that it worked`,
    intro: 'I’ll start from the requests themselves; the feature’s name may hide different needs.',
    search: 'notebook',
    reads: ['docs/roadmap.md', 'support/triage.md'],
    found:
      'Of 23 requests, 19 want to share with a team. Only 4 want it public. That sets the scope.',
    answer: `The brief is ready. It covers **sharing a notebook with a team, to read or to edit**. Public links and comments are out for now.

I need one decision from you: may a guest from outside the workspace open a shared notebook? I wrote it as “not yet”.`,
    deliverable: {
      name: 'shared-notebooks.md',
      title: 'Brief: shared notebooks',
      content: `# Shared notebooks

**Problem.** “I copy my notes into a chat so that my team can read them.” 19 of 23 requests say this.

**In:** share a notebook with people or a team, to read or to edit. See who has access. Stop sharing.

**Out:** public links, comments, guests from outside.

**It worked when** 30% of teams share a notebook in their first month.
`,
    },
  },
  'Wait for the legal copy for the signup page': {
    brief: `The sign-up page needs the final terms before the beta.

Waiting for the lawyer’s answer. Nothing for an agent to do until then.`,
    intro: 'I’ll check whether the text has arrived.',
    found: 'It has not.',
    answer: 'The legal text is not here yet, so there is nothing to change.',
  },
  'Check dependencies for security fixes': {
    brief: `Every Monday.

- [ ] Take security fixes
- [ ] Leave larger upgrades as a list`,
    intro: 'I’ll list what is out of date and separate security fixes from the rest.',
    reads: ['package.json'],
    found: 'One package has a security fix, and it is a patch release.',
    files: [
      edit(
        'package.json',
        31,
        `
     "drizzle-orm": "^0.44.0",
-    "undici": "^7.10.0",
+    "undici": "^7.10.2",
     "zod": "^4.1.0"
`,
      ),
    ],
    check: {
      command: 'pnpm audit --prod && pnpm test',
      output: 'No known vulnerabilities found\n\nTests  214 passed (214)',
    },
    tests: { suite: 'all', passed: 214, coverage: 88 },
    answer: `One security fix was due, and I took it: **undici 7.10.2**. All 214 tests pass, and the audit is clean.

Two larger upgrades can wait until after the beta.`,
  },
  'What should we finish first for the public beta?': {
    brief: '',
    intro: 'Let me compare the open tasks with what the goal needs.',
    reads: ['docs/roadmap.md'],
    found: 'Most of the goal is done or in review.',
    answer: `I would go in this order:

1. **Rate limit the public API.** It is ready and waits only for a review.
2. **The getting-started guide.** The changelog links to it.
3. **Webhook retries.** Two beta customers depend on webhooks.

Keyboard shortcuts are nice to have. The legal text for the sign-up page is the one thing we cannot speed up ourselves.`,
  },
  'What could make us miss the date?': {
    brief: '',
    intro: 'Let me look at what is blocked and what waits for something else.',
    found: 'Two things stand out.',
    answer: `Two things:

- **The legal text.** Without it the sign-up page cannot open. I would ask for a date this week.
- **Reviews.** Three finished tasks wait for one. Half an hour from you clears them.

The code itself is on time.`,
  },
  'How do I keep an Apex trigger within the limits?': {
    brief: '',
    intro: 'Let me show you how this project does it.',
    reads: ['force-app/main/default/classes/ContactTriggerHandler.cls'],
    found: 'The Contact trigger is a good example.',
    answer: `Four habits cover most of it:

1. **No query and no DML inside a loop.** Collect the ids, then query once.
2. **One handler class per object.** The trigger only calls it.
3. **Leave early** when nothing you care about changed.
4. **Test with 200 records.** One record hides every bulk problem.

\`\`\`apex
Set<Id> renamed = new Set<Id>();
for (Contact c : contacts) {
    if (c.Name != oldMap.get(c.Id).Name) {
        renamed.add(c.Id);
    }
}
\`\`\`

Slow work, such as callouts, goes to a Queueable.`,
  },
};
