// Picks the next GitHub issue the autonomous dev loop should work on.
//
// The rules mirror .claude/skills/start-work-item step 2, but in plain code so they are
// deterministic and easy to review:
//   1. Milestones in order (F0 → F4), then issue number (issues are numbered in build order).
//   2. Skip `manual` (Oguz's), `gate` (run last, by Oguz), `blocked` (the loop gave up on it).
//   3. Skip `needs-scoping` unless AUTOLOOP_AUTO_SCOPE=1.
//   4. Skip issues that already have an open PR (in review: Oguz merges).
//   5. Respect "## Depends on": every listed issue must be closed (closed = its PR merged).
//   6. Strict milestones (default): never start F(n+1) while F(n) still has open issues,
//      gates included. AUTOLOOP_STRICT_MILESTONES=0 lets the loop move past open gates.
//
// Output (stdout, one JSON object):
//   { action: "work",  issue: { number, title, branch, resume, needsScoping } }
//   { action: "wait",  reason }   nothing startable now, but open PRs may unblock work later
//   { action: "done",  reason }   nothing left the loop could ever do
// With --explain it prints a human-readable table of every open issue to stderr as well.
//
// With --branch <name> it only answers "can the loop continue the issue branch that is checked
// out right now?" (a run that stopped early leaves its work there). Output:
//   { action: "work", issue: { ..., resume: true, local: true } }  continue on this branch
//   { action: "stop", reason }                                     leftover work the loop must not touch
//   { action: "none" }                                             not an issue branch: normal picking
import { execFileSync } from 'node:child_process';

const REPO = process.env.AUTOLOOP_REPO ?? 'oguzalp/crewfloor';
const AUTO_SCOPE = process.env.AUTOLOOP_AUTO_SCOPE === '1';
const STRICT = process.env.AUTOLOOP_STRICT_MILESTONES !== '0';
const explain = process.argv.includes('--explain');

function ghApi(path) {
  // REST + --paginate --slurp works everywhere `gh` is signed in (no GraphQL needed).
  const out = execFileSync('gh', ['api', '--paginate', '--slurp', path], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(out).flat();
}

// "## Depends on\n\n#7, #6\n\n## Scope" → [7, 6]
export function parseDependsOn(body = '') {
  const match = body.match(/^##+\s*Depends on\s*$([\s\S]*?)(?=^##+\s|(?![\s\S]))/im);
  if (!match) return [];
  return [...match[1].matchAll(/#(\d+)/g)].map((m) => Number(m[1]));
}

function slugify(title) {
  const words = title
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !['a', 'an', 'the', 'and', 'of', 'on', 'for', 'to', 'with'].includes(w));
  return words.slice(0, 3).join('-') || 'work';
}

function load() {
  const issues = ghApi(`repos/${REPO}/issues?state=all&per_page=100`).filter(
    (i) => !i.pull_request,
  );
  const pulls = ghApi(`repos/${REPO}/pulls?state=open&per_page=100`);
  const branches = ghApi(`repos/${REPO}/branches?per_page=100`).map((b) => b.name);
  return { issues, pulls, branches };
}

// Pure decision for --branch, so it can be unit tested. `issue` is the GitHub issue (or null).
export function decideForBranch(branch, issue, pulls = []) {
  const match = /^(\d+)-/.exec(branch ?? '');
  if (!match) return { action: 'none' };
  const n = Number(match[1]);
  const leftover = `branch ${branch} has work from an earlier run`;
  if (!issue) return { action: 'stop', reason: `${leftover}, but issue #${n} was not found` };
  if (issue.state !== 'open') {
    return {
      action: 'stop',
      reason: `${leftover}, but #${n} is closed: keep or delete it, then switch to main`,
    };
  }
  const labels = issue.labels.map((l) => l.name);
  if (labels.includes('blocked')) {
    return {
      action: 'stop',
      reason: `${leftover}, but #${n} is labelled blocked: decide on it first`,
    };
  }
  const pr = pulls.find((p) => p.head.ref === branch);
  if (pr) {
    return {
      action: 'stop',
      reason: `${leftover}, but PR #${pr.number} is already open for it: push or stash the changes, then switch to main`,
    };
  }
  return {
    action: 'work',
    issue: {
      number: n,
      title: issue.title,
      branch,
      resume: true,
      local: true,
      needsScoping: labels.includes('needs-scoping'),
    },
  };
}

function classify({ issues, pulls, branches }) {
  const state = new Map(issues.map((i) => [i.number, i.state]));
  const open = issues
    .filter((i) => i.state === 'open')
    // Issues without a milestone sort last ('\uffff'); within a milestone, by number.
    .sort(
      (a, b) =>
        (a.milestone?.title ?? '\uffff').localeCompare(b.milestone?.title ?? '\uffff', 'en') ||
        a.number - b.number,
    );
  return open.map((issue) => {
    const labels = issue.labels.map((l) => l.name);
    const n = issue.number;
    const prFor = pulls.find(
      (p) =>
        p.head.ref.startsWith(`${n}-`) || new RegExp(`closes #${n}\\b`, 'i').test(p.body ?? ''),
    );
    const branch = branches.find((b) => b.startsWith(`${n}-`));
    const waitingOn = parseDependsOn(issue.body).filter((d) => state.get(d) !== 'closed');
    let status = 'startable';
    if (!issue.milestone) status = 'skip: no milestone';
    else if (labels.includes('manual')) status = 'skip: manual (Oguz)';
    else if (labels.includes('gate')) status = 'skip: gate (Oguz runs it last)';
    else if (labels.includes('blocked')) status = 'skip: blocked (loop gave up)';
    else if (labels.includes('needs-scoping') && !AUTO_SCOPE) status = 'skip: needs-scoping';
    else if (prFor) status = `in review: PR #${prFor.number}`;
    else if (waitingOn.length) status = `waiting on ${waitingOn.map((d) => `#${d}`).join(', ')}`;
    return {
      number: n,
      title: issue.title,
      milestone: issue.milestone?.title ?? '--',
      status,
      branch: branch ?? `${n}-${slugify(issue.title)}`,
      resume: Boolean(branch) && !prFor,
      needsScoping: labels.includes('needs-scoping'),
    };
  });
}

function decide(rows) {
  const milestones = [...new Set(rows.filter((r) => r.milestone !== '--').map((r) => r.milestone))];
  const current = milestones[0];
  const candidates = STRICT ? rows.filter((r) => r.milestone === current) : rows;
  const next = candidates.find((r) => r.status === 'startable');
  if (next) return { action: 'work', issue: next };
  const inReview = rows.filter((r) => r.status.startsWith('in review'));
  if (inReview.length) {
    return { action: 'wait', reason: `nothing startable; ${inReview.length} PR(s) in review` };
  }
  if (STRICT && current) {
    const left = candidates.map((r) => `#${r.number} (${r.status})`).join(', ');
    return {
      action: 'done',
      reason: `milestone ${current} has nothing the loop may start: ${left}`,
    };
  }
  return { action: 'done', reason: 'no open issue the loop may start' };
}

function printTable(rows, decision) {
  const line = (r) =>
    `  #${String(r.number).padEnd(4)} ${r.milestone.slice(0, 2).padEnd(3)} ${r.status.padEnd(34)} ${r.title}`;
  console.error(`Open issues in ${REPO} (strict milestones: ${STRICT}, auto-scope: ${AUTO_SCOPE})`);
  for (const r of rows) console.error(line(r));
  const what = decision.issue
    ? `work on #${decision.issue.number} on branch ${decision.issue.branch}${decision.issue.resume ? ' (resume)' : ''}`
    : `${decision.action}: ${decision.reason}`;
  console.error(`\nNext: ${what}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const branchArg = process.argv.indexOf('--branch');
  if (branchArg !== -1) {
    const branch = process.argv[branchArg + 1];
    const n = /^(\d+)-/.exec(branch ?? '')?.[1];
    if (!n) {
      console.log(JSON.stringify({ action: 'none' }));
    } else {
      let issue = null;
      try {
        issue = JSON.parse(
          execFileSync('gh', ['api', `repos/${REPO}/issues/${n}`], { encoding: 'utf8' }),
        );
      } catch {
        // not found: decideForBranch reports it
      }
      const pulls = ghApi(`repos/${REPO}/pulls?state=open&per_page=100`);
      console.log(JSON.stringify(decideForBranch(branch, issue, pulls)));
    }
    process.exit(0);
  }
  const rows = classify(load());
  const decision = decide(rows);
  if (explain) printTable(rows, decision);
  console.log(JSON.stringify(decision));
}
