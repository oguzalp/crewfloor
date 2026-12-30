/** Stories of the demo's lumen-api tasks (stories.ts). */
import { create, edit, type Stories } from './story.js';

export const apiStories: Stories = {
  'Add a password reset flow': {
    brief: `People who forget their password can only write to support today.

- [ ] A reset link by email, valid for 30 minutes and only once
- [ ] The answer is the same whether or not the address has an account
- [ ] A reset signs out every other session`,
    intro: 'I’ll start with how sign-in and sessions work today, then add the reset next to them.',
    search: 'createSession',
    reads: ['src/auth/sessions.ts'],
    found:
      'Sessions already have `revokeAll`, so the reset only needs its own single-use token. I’ll store its hash, never the token.',
    files: [
      create(
        'src/auth/password-reset.ts',
        `
import { createHash, randomBytes } from 'node:crypto';
import { db } from '../db';
import { hashPassword } from './passwords';
import { revokeAll } from './sessions';

const VALID_MS = 30 * 60_000;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export async function requestReset(email: string, send: (link: string) => Promise<void>) {
  const user = await db.users.findByEmail(email);
  // Same answer either way, so nobody can test which addresses have an account.
  if (!user) return;
  const token = randomBytes(32).toString('base64url');
  await db.resets.insert({ userId: user.id, hash: hash(token), expiresAt: Date.now() + VALID_MS });
  await send('/reset-password?token=' + token);
}

export async function resetPassword(token: string, password: string) {
  const reset = await db.resets.take(hash(token));
  if (!reset || reset.expiresAt < Date.now()) throw new Error('This link has expired');
  await db.users.update(reset.userId, { passwordHash: await hashPassword(password) });
  await revokeAll(reset.userId);
}
`,
      ),
      edit(
        'src/routes/auth.ts',
        41,
        `
 router.post('/auth/login', rateLimited, login);
 router.post('/auth/logout', logout);
+router.post('/auth/reset-request', rateLimited, resetRequest);
+router.post('/auth/reset', rateLimited, reset);
 router.get('/auth/session', currentSession);
`,
      ),
    ],
    check: {
      command: 'pnpm vitest run test/password-reset.test.ts',
      output: '✓ test/password-reset.test.ts (6 tests) 412ms\n\nTests  6 passed (6)',
    },
    tests: { suite: 'password-reset', passed: 6, coverage: 96 },
    answer: `The password reset works end to end:

- **Request:** \`POST /auth/reset-request\` always answers 202, with or without an account.
- **Reset:** the link works once and for 30 minutes. Only its hash is stored.
- **Sessions:** a reset signs out every other device.

Six tests cover it, including an expired and a used link.`,
  },
  'Fix the flaky export test': {
    brief: `\`export.test.ts\` fails about once in ten runs, always on “file is ready”.

- [ ] Find the cause, not a longer timeout
- [ ] 50 runs in a row pass`,
    intro: 'I’ll repeat the test first to see how it fails before I read any code.',
    search: 'waitForTimeout',
    reads: ['src/jobs/export-worker.ts'],
    found:
      'Found it: the test sleeps 500 ms and then expects the file, but the worker polls every second. It passes only when the poll falls inside the sleep.',
    files: [
      edit(
        'test/export.test.ts',
        28,
        `
   const { id } = await startExport(workspace);
-  await sleep(500);
-  const job = await getExport(id);
+  const job = await waitFor(() => getExport(id), (j) => j.status === 'ready');
   expect(job.status).toBe('ready');
   expect(job.rows).toBe(120);
`,
      ),
      create(
        'test/helpers/wait-for.ts',
        `
/** Polls until the check passes; fails with the last value instead of a bare timeout. */
export async function waitFor<T>(read: () => Promise<T>, ok: (value: T) => boolean, ms = 10_000) {
  const until = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (ok(value)) return value;
    if (Date.now() > until) throw new Error('Timed out at ' + JSON.stringify(value));
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
`,
      ),
    ],
    check: {
      command: 'pnpm vitest run test/export.test.ts --repeat 50',
      output: '✓ test/export.test.ts (50 repeats) 31.2s\n\nTests  50 passed (50)',
    },
    tests: { suite: 'export', passed: 50 },
    answer: `The test raced the export worker: it slept 500 ms, while the worker looks for jobs once a second.

It now waits for the job’s own status. **50 of 50 runs pass**, and the test is faster on average. The helper \`waitFor\` can replace four more sleeps in this suite; I left those alone.`,
    note: 'Wait for a status with test/helpers/wait-for.ts; fixed sleeps race the workers.',
  },
  'Publish the API reference': {
    brief: `Outside developers need a reference before the beta.

- [ ] Every public endpoint with a request and an answer
- [ ] Authentication and errors explained once, at the top`,
    intro: 'I’ll list the public routes first, so the reference misses none.',
    search: 'router\\.(get|post|patch|delete)',
    reads: ['src/routes/index.ts', 'src/errors.ts'],
    found: 'There are 14 public endpoints in four groups: notes, search, exports and webhooks.',
    files: [
      create(
        'docs/api/reference.md',
        `
# Lumen API

Send your key as \`Authorization: Bearer <key>\`. Errors are JSON with \`error\` and \`code\`.

## Notes

### List notes

\`\`\`http
GET /v1/notes?limit=20
\`\`\`

Newest first. The answer has \`items\` and, when there are more, \`nextCursor\`.

### Create a note

\`\`\`http
POST /v1/notes
{ "title": "Call with Ana", "body": "Asked for CSV export" }
\`\`\`

Answers 201 with the note.
`,
      ),
    ],
    check: {
      command: 'pnpm docs:links',
      output: '14 endpoints documented, 0 missing\n38 links checked, 0 broken',
    },
    answer: `The reference covers all **14 public endpoints**, each with a request and an answer. Authentication, errors and paging are explained once at the top.

The link check passes. A script now fails the docs build when a new public endpoint has no entry.`,
    deliverable: {
      name: 'api-reference.md',
      title: 'API reference for outside developers',
      content: `# Lumen API

Send your key as \`Authorization: Bearer <key>\`. Errors are JSON with \`error\` and \`code\`.

| Endpoint | What it does |
| --- | --- |
| \`GET /v1/notes\` | Lists notes, newest first |
| \`POST /v1/notes\` | Creates a note |
| \`GET /v1/search\` | Finds notes by text |
| \`POST /v1/exports\` | Starts a CSV export |
| \`POST /v1/webhooks\` | Adds an address for events |
`,
    },
  },
  'Make CSV export idempotent': {
    brief: `A client that repeats a slow request gets two export jobs and two emails.

- [ ] The same \`Idempotency-Key\` returns the first job
- [ ] The same key with another body is refused
- [ ] Two requests at the same moment make one job`,
    intro: 'Let me look at how an export starts today and where a repeat could slip through.',
    search: 'exportJobs',
    reads: ['src/services/exports.ts', 'src/db/schema.ts'],
    found:
      'The route inserts a job on every call. A unique index on the key makes the database decide, so two requests at once are safe too.',
    files: [
      edit(
        'src/routes/exports.ts',
        18,
        `
 router.post('/v1/exports', async (req, res) => {
-  const job = await exports.start(req.workspaceId, req.body);
+  const key = idempotencyKey.parse(req.get('Idempotency-Key'));
+  const { job, repeated } = await exports.startOnce(req.workspaceId, key, req.body);
+  if (repeated) res.set('Idempotent-Replay', 'true');
   res.status(202).json(job);
 });
`,
      ),
      edit(
        'src/services/exports.ts',
        52,
        `
+/** The unique index decides, so two requests at the same moment still make one job. */
+export async function startOnce(workspaceId: string, key: string, input: ExportInput) {
+  const [created] = await db.exportJobs.insertIgnore({ workspaceId, key, input });
+  if (created) return { job: created, repeated: false };
+  const job = await db.exportJobs.byKey(workspaceId, key);
+  if (!isEqual(job.input, input)) throw new ConflictError('This key was used for another export');
+  return { job, repeated: true };
+}
+
 export async function finish(id: string, file: string) {
   await db.exportJobs.update(id, { status: 'ready', file });
 }
`,
      ),
      create(
        'migrations/0031_export_key.sql',
        `
ALTER TABLE export_jobs ADD COLUMN key text;
CREATE UNIQUE INDEX export_jobs_key ON export_jobs (workspace_id, key) WHERE key IS NOT NULL;
`,
      ),
    ],
    check: {
      command: 'pnpm vitest run test/exports.test.ts',
      output: '✓ test/exports.test.ts (9 tests) 1.1s\n\nTests  9 passed (9)',
    },
    tests: { suite: 'exports', passed: 9, coverage: 93 },
    answer: `A repeated export request now returns the first job instead of starting a second one.

- The same key with another body answers **409**.
- A unique index settles two requests that arrive together.
- Old clients without a key work as before.

The migration adds one nullable column, so it needs no downtime.`,
    comment: 'The mobile app can send the key from its next version on; nothing breaks until then.',
    sentBack: {
      problem:
        'Nothing tests two requests at the same moment, and that is the case the index is for. Please add it.',
      fixed: 'Added the missing test: ten requests with one key at once now make exactly one job.',
      files: [
        edit(
          'test/exports.test.ts',
          74,
          `
+it('makes one job from ten requests at the same moment', async () => {
+  const key = randomUUID();
+  const all = await Promise.all(Array.from({ length: 10 }, () => startExport({ key })));
+  expect(new Set(all.map((job) => job.id)).size).toBe(1);
+});
+
 it('refuses the key for another export', async () => {
`,
        ),
      ],
    },
  },
  'Review the export pull request': {
    brief: `Independent review of the idempotent export before it is merged.

- [ ] Correctness under parallel requests
- [ ] The migration is safe on a full table`,
    intro: 'I’ll read the change with one question in mind: what happens when two requests race?',
    search: 'insertIgnore',
    reads: ['src/services/exports.ts', 'migrations/0031_export_key.sql', 'test/exports.test.ts'],
    found:
      'The unique index holds the guarantee, so the race is covered. Two smaller things remain.',
    check: {
      command: 'pnpm vitest run test/exports.test.ts',
      output: '✓ test/exports.test.ts (10 tests) 1.2s\n\nTests  10 passed (10)',
    },
    answer: `**Good to merge after one change.**

1. \`migrations/0031_export_key.sql\`: create the index \`CONCURRENTLY\`. On a full table the plain form blocks new exports while it builds.
2. Nit: \`startOnce\` reads the job again after a conflict. Fine at this size.

The parallel case is correct and has a test.`,
  },
  'Rate limit the public API': {
    brief: `One customer’s script took a third of our capacity last week.

- [ ] 100 requests a minute per API key
- [ ] 429 with \`Retry-After\`
- [ ] Limits hold across all API servers`,
    intro:
      'I’ll check what the servers share, because a counter in memory would not hold across them.',
    search: 'authenticateKey',
    reads: ['src/middleware/auth.ts', 'src/redis.ts'],
    found:
      'All servers share Redis, so the counter belongs there. The limit goes right after the key check, before any work is done.',
    files: [
      create(
        'src/middleware/rate-limit.ts',
        `
import { redis } from '../redis';

const LIMIT = 100;
const WINDOW_S = 60;

/** A fixed window per API key, counted in Redis so that every server sees the same number. */
export async function rateLimit(req: Request, res: Response, next: NextFunction) {
  const key = 'rate:' + req.apiKey.id;
  const [count, ttl] = await redis.multi().incr(key).ttl(key).exec();
  if (ttl < 0) await redis.expire(key, WINDOW_S);
  res.set('RateLimit-Remaining', String(Math.max(0, LIMIT - count)));
  if (count <= LIMIT) return next();
  res.set('Retry-After', String(ttl < 0 ? WINDOW_S : ttl));
  res.status(429).json({ error: 'Too many requests', code: 'rate_limited' });
}
`,
      ),
      edit(
        'src/app.ts',
        33,
        `
 app.use('/v1', authenticateKey);
+app.use('/v1', rateLimit);
 app.use('/v1', routes);
`,
      ),
    ],
    check: {
      command: 'pnpm vitest run test/rate-limit.test.ts',
      output: '✓ test/rate-limit.test.ts (5 tests) 640ms\n\nTests  5 passed (5)',
    },
    tests: { suite: 'rate-limit', passed: 5, coverage: 91 },
    answer: `Each API key now gets **100 requests a minute**, counted in Redis, so the limit holds across all servers.

Over the limit the API answers 429 with \`Retry-After\`. Every answer carries \`RateLimit-Remaining\`, so clients can slow down in time.

If Redis is down, requests fail. Say so if you would rather let them through.`,
    comment: 'Open question for the review: should requests pass when Redis is down?',
  },
  'Review the rate limit pull request': {
    brief: `Independent review of the rate limit before the beta.

- [ ] No way around the limit
- [ ] A clear answer for clients that hit it`,
    intro: 'I’ll look for ways around the limit first, then at what a client sees.',
    search: 'rateLimit',
    reads: ['src/middleware/rate-limit.ts', 'src/app.ts'],
    found: 'The limit runs after the key check, so a request without a valid key never counts.',
    check: {
      command: 'pnpm vitest run test/rate-limit.test.ts',
      output: '✓ test/rate-limit.test.ts (5 tests) 655ms\n\nTests  5 passed (5)',
    },
    answer: `**One finding to fix, the rest is good.**

1. \`rate-limit.ts\`: \`incr\` and \`expire\` are two calls. If the server stops between them, the key never expires and that customer stays blocked. Set the expiry in the same transaction.
2. The 429 answer is clear, and \`Retry-After\` is right.

I found no way around the limit with one key.`,
  },
  'Webhook retries with exponential backoff': {
    brief: `A webhook that fails once is lost today.

- [ ] Up to 6 tries over about an hour
- [ ] No retry when the receiver answers 410
- [ ] The last error is visible to the customer`,
    intro: 'Let me see how deliveries are stored now and what a failure leaves behind.',
    search: 'deliverWebhook',
    reads: ['src/jobs/webhooks.ts', 'src/db/schema.ts'],
    found:
      'A failed delivery is only logged. The table already has a status, so it needs a next try and an attempt count.',
    files: [
      edit(
        'src/jobs/webhooks.ts',
        22,
        `
+const MAX_ATTEMPTS = 6;
+/** 1, 2, 4, 8, 16 … minutes, with up to 20% added so that receivers are not hit all at once. */
+export const backoff = (attempt: number) => 60_000 * 2 ** (attempt - 1) * (1 + Math.random() / 5);
+
 export async function deliverWebhook(delivery: Delivery) {
   const response = await post(delivery.url, delivery.body).catch(asFailure);
-  if (!response.ok) log.warn('Webhook failed', { id: delivery.id });
+  if (response.ok) return deliveries.done(delivery.id);
+  const attempt = delivery.attempt + 1;
+  // 410 Gone: the receiver asks us to stop.
+  if (response.status === 410 || attempt >= MAX_ATTEMPTS)
+    return deliveries.giveUp(delivery.id, response.error);
+  return deliveries.retryAt(delivery.id, attempt, Date.now() + backoff(attempt), response.error);
 }
`,
      ),
      create(
        'migrations/0032_webhook_attempts.sql',
        `
ALTER TABLE webhook_deliveries
  ADD COLUMN attempt int NOT NULL DEFAULT 0,
  ADD COLUMN next_at timestamptz,
  ADD COLUMN last_error text;
`,
      ),
    ],
    check: {
      command: 'pnpm vitest run test/webhooks.test.ts',
      output: '✓ test/webhooks.test.ts (8 tests) 730ms\n\nTests  8 passed (8)',
    },
    tests: { suite: 'webhooks', passed: 8, coverage: 92 },
    answer: `A failed webhook is now tried **six times over about half an hour**, with growing gaps and some randomness.

- **410** stops the retries at once.
- The attempt count, the next try and the last error are stored, and the API returns them.
- The tests use a fake clock, so they take under a second.

The brief asks for about an hour. A seventh try would reach it; tell me if you want it.`,
    sentBack: {
      problem:
        'A receiver that never answers holds the worker forever, because the request has no timeout. Please add one and a test for it.',
      fixed: 'Added a 10-second timeout: a receiver that hangs now counts as a failed try.',
      files: [
        edit(
          'src/http.ts',
          9,
          `
 export const post = (url: string, body: string) =>
-  fetch(url, { method: 'POST', body, headers });
+  fetch(url, { method: 'POST', body, headers, signal: AbortSignal.timeout(10_000) });
`,
        ),
      ],
    },
  },
  'Paginate the notes endpoint': {
    brief: `\`GET /v1/notes\` returns everything; the largest workspace waits 9 seconds.

- [ ] Pages by cursor, 20 by default and 100 at most
- [ ] No note missing or twice while others write`,
    intro: 'I’ll check how notes are sorted, because a cursor needs an order without ties.',
    search: 'listNotes',
    reads: ['src/routes/notes.ts', 'src/services/notes.ts'],
    found: 'Notes sort by time only, and imports share a time. The id has to break the tie.',
    files: [
      edit(
        'src/services/notes.ts',
        14,
        `
-export const listNotes = (workspaceId: string) =>
-  db.notes.where({ workspaceId }).orderBy('created_at desc');
+/** The id breaks ties between notes of the same moment, so no page skips or repeats one. */
+export async function listNotes(workspaceId: string, limit: number, cursor?: Cursor) {
+  const rows = await db.notes
+    .where({ workspaceId })
+    .before(cursor && [cursor.createdAt, cursor.id])
+    .orderBy('created_at desc, id desc')
+    .limit(limit + 1);
+  const items = rows.slice(0, limit);
+  return { items, nextCursor: rows.length > limit ? encode(items.at(-1)!) : null };
+}
`,
      ),
      edit(
        'src/routes/notes.ts',
        11,
        `
 router.get('/v1/notes', async (req, res) => {
-  res.json(await listNotes(req.workspaceId));
+  const { limit, cursor } = pageQuery.parse(req.query);
+  res.json(await listNotes(req.workspaceId, limit, cursor));
 });
`,
      ),
    ],
    check: {
      command: 'pnpm vitest run test/notes.test.ts',
      output: '✓ test/notes.test.ts (12 tests) 880ms\n\nTests  12 passed (12)',
    },
    tests: { suite: 'notes', passed: 12, coverage: 94 },
    answer: `\`GET /v1/notes\` now returns pages: 20 notes by default, 100 at most, with \`nextCursor\` for the next one.

On the largest test workspace the first page takes **38 ms instead of 9 s**. Notes written while someone pages neither repeat nor go missing.

This changes the answer’s shape, so it belongs in the changelog.`,
  },
  'Review the pagination pull request': {
    brief: `Independent review of the paged notes endpoint.

- [ ] Correct at page borders
- [ ] The query uses an index`,
    intro: 'Page borders are where this goes wrong, so I’ll start with the cursor.',
    search: 'nextCursor',
    reads: ['src/services/notes.ts', 'test/notes.test.ts'],
    found: 'The tie-break on the id is right, and a test covers notes of the same moment.',
    check: {
      command: 'pnpm db:explain notes-page',
      output: 'Index Scan using notes_workspace_created_id on notes  (actual time=0.03..0.41)',
    },
    answer: `**No blocking findings.**

- Page borders are correct, also for notes of the same moment.
- The query uses the index; there is no sequential scan.
- Suggestion: a broken cursor answers 500 today. A 400 would tell the client what is wrong.`,
  },
  'Document the webhook events': {
    brief: `Customers ask what we send and when.

- [ ] Every event with an example body
- [ ] How to check the signature
- [ ] How retries work`,
    intro: 'I’ll take the event names from the code, so the page matches what we really send.',
    search: 'emitEvent',
    reads: ['src/jobs/webhooks.ts', 'src/events.ts'],
    found:
      'There are five events. The signature uses the raw body, which is the part people get wrong.',
    files: [
      create(
        'docs/api/webhooks.md',
        `
# Webhooks

| Event | When |
| --- | --- |
| \`note.created\` | A note is saved for the first time |
| \`note.updated\` | Its title or text changes |
| \`note.deleted\` | It is moved to the bin |
| \`export.ready\` | A CSV file can be downloaded |
| \`export.failed\` | An export stopped with an error |

## Check the signature

Compute an HMAC-SHA256 of the **raw body** with your secret and compare it to \`Lumen-Signature\`.
Parse the JSON only after that: a parsed and printed body is no longer the same text.
`,
      ),
    ],
    check: { command: 'pnpm docs:links', output: '41 links checked, 0 broken' },
    answer: `The webhook page lists all **five events** with an example body each, shows how to check the signature, and explains the retries.

The examples come from the test fixtures, so they stay right when the events change.`,
  },
};
