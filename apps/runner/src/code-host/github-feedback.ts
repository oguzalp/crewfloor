import { z } from 'zod';
import {
  botLogin,
  FEEDBACK_BODY_CHARS,
  FEEDBACK_CHECKS_MAX,
  FEEDBACK_COMMENTS_MAX,
  FEEDBACK_LOG_CHARS,
  FEEDBACK_LOGS_MAX,
  redact,
  type FailedCheck,
  type FeedbackRequest,
  type HostComment,
  type MergeFeedback,
} from '@crewfloor/shared';
import { API, githubCall } from '../github.js';
import { parseReply, send } from '../tracker-http.js';

export const GOOD = new Set(['success', 'neutral', 'skipped']);
const THREAD_PAGES = 5;
const LOG_BYTES = 256 * 1024;

const checkRunsSchema = z.object({
  check_runs: z.array(
    z.object({
      name: z.string(),
      status: z.string(),
      conclusion: z.string().nullable(),
      html_url: z.string().nullable().optional(),
      details_url: z.string().nullable().optional(),
      output: z
        .object({
          title: z.string().nullable().optional(),
          summary: z.string().nullable().optional(),
        })
        .nullable()
        .optional(),
    }),
  ),
});
const combinedSchema = z.object({
  statuses: z
    .array(
      z.object({
        context: z.string(),
        state: z.string(),
        description: z.string().nullable().optional(),
        target_url: z.string().nullable().optional(),
      }),
    )
    .default([]),
});
const authorSchema = z.object({ login: z.string(), __typename: z.string() }).nullable();
const threadsSchema = z.object({
  repository: z.object({
    pullRequest: z.object({
      url: z.string(),
      latestOpinionatedReviews: z.object({
        nodes: z.array(
          z.object({
            id: z.string(),
            state: z.string(),
            body: z.string(),
            url: z.string(),
            submittedAt: z.string().nullable(),
            author: authorSchema,
          }),
        ),
      }),
      reviewThreads: z.object({
        pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
        nodes: z.array(
          z.object({
            isResolved: z.boolean(),
            path: z.string(),
            line: z.number().nullable(),
            comments: z.object({
              nodes: z.array(
                z.object({
                  id: z.string(),
                  state: z.string(),
                  body: z.string(),
                  url: z.string(),
                  createdAt: z.string(),
                  author: authorSchema,
                }),
              ),
            }),
          }),
        ),
      }),
    }),
  }),
});
type PullReviews = z.infer<typeof threadsSchema>['repository']['pullRequest'];
const permissionSchema = z.object({ permission: z.string() });

// Only GraphQL says whether a review thread is resolved.
const QUERY = `query($owner:String!,$name:String!,$number:Int!,$after:String){
  repository(owner:$owner,name:$name){ pullRequest(number:$number){
    url
    latestOpinionatedReviews(first:50){ nodes{ id state body url submittedAt author{ login __typename } } }
    reviewThreads(first:100,after:$after){ pageInfo{ hasNextPage endCursor } nodes{
      isResolved path line
      comments(first:50){ nodes{ id state body url createdAt author{ login __typename } } }
    } }
  } }
}`;

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);
/** Redacts before it cuts, so half a secret can never slip through. */
const cut = (raw: string, max: number) => {
  const text = redact(raw) as string;
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
};

/** The end of an Actions log, up to its last error: what follows is only clean-up. */
export function logEnd(log: string) {
  const lines = log
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/, ''));
  const error = lines.map((l) => l.startsWith('##[error]')).lastIndexOf(true);
  const text: string = redact((error < 0 ? lines : lines.slice(0, error + 1)).join('\n').trim());
  return text.length > FEEDBACK_LOG_CHARS ? '…' + text.slice(1 - FEEDBACK_LOG_CHARS) : text;
}

/** Reads a body to its end but keeps only the last part: a log can be very long. */
async function tail(response: Response) {
  const reader = response.body?.getReader();
  let kept = Buffer.alloc(0);
  for (let part = await reader?.read(); part && !part.done; part = await reader?.read())
    kept = Buffer.from(Buffer.concat([kept, part.value]).subarray(-LOG_BYTES));
  return kept.toString('utf8');
}

export type FeedbackResult = Pick<
  MergeFeedback,
  'url' | 'checks' | 'comments' | 'omitted' | 'missing'
> & {
  /** Review comments could not be read, so nobody knows whether one is open. */
  blind: boolean;
};

/**
 * #178: the failed checks and open review comments of one pull request on GitHub. Comments count
 * only from people who can write to the repository and from the bots named in the project. A part
 * that cannot be read is named in `missing`; the rest is still returned.
 */
export function githubFeedback(
  owner: string,
  name: string,
  token: string,
  request: typeof fetch,
  /** A token that may read Actions logs, when the merge token is limited to other permissions. */
  logsToken: () => Promise<string | undefined> = async () => token,
) {
  const repo = `${owner}/${name}`;
  const call = githubCall(token, repo, request);

  async function log(checkUrl: string | null) {
    const job = /\/actions\/runs\/\d+\/jobs?\/(\d+)/.exec(checkUrl ?? '')?.[1];
    if (!job) return null;
    const path = `/repos/${repo}/actions/jobs/${job}/logs`;
    // GitHub answers with a redirect to a signed address; fetch drops the token on that host.
    const headers = {
      Authorization: `Bearer ${(await logsToken()) ?? token}`,
      'User-Agent': 'crewfloor',
    };
    const response = await send('GitHub', request, API + path, { headers }, `GET ${path}`);
    if (!response.ok) throw new Error(`GitHub ${response.status} for the log`);
    return logEnd(await tail(response)) || null;
  }

  async function failedChecks(sha: string, missing: string[]) {
    const at = `/repos/${repo}/commits/${sha}`;
    const runs = parseReply(
      'GitHub',
      checkRunsSchema,
      (await call('GET', `${at}/check-runs?per_page=100`)).json,
      'check runs',
    ).check_runs.filter((x) => x.status === 'completed' && !GOOD.has(x.conclusion ?? ''));
    const { statuses } = parseReply(
      'GitHub',
      combinedSchema,
      (await call('GET', `${at}/status`)).json,
      'commit status',
    );
    const checks: FailedCheck[] = [];
    for (const [i, x] of runs.slice(0, FEEDBACK_CHECKS_MAX).entries()) {
      const text = [x.output?.title, x.output?.summary].filter(Boolean).join('\n');
      let end: string | null = null;
      if (i < FEEDBACK_LOGS_MAX)
        try {
          end = await log(x.details_url ?? x.html_url ?? null);
        } catch (e) {
          missing.push(cut(`the log of check ${x.name} (${reason(e)})`, 500));
        }
      checks.push({
        name: cut(x.name, 200),
        url: x.html_url ?? x.details_url ?? null,
        summary: text ? cut(text, FEEDBACK_BODY_CHARS) : null,
        log: end,
      });
    }
    const red = statuses.filter((x) => x.state === 'failure' || x.state === 'error');
    for (const x of red)
      checks.push({
        name: cut(x.context, 200),
        url: x.target_url || null,
        summary: x.description ? cut(x.description, FEEDBACK_BODY_CHARS) : null,
        log: null,
      });
    return {
      checks: checks.slice(0, FEEDBACK_CHECKS_MAX),
      total: runs.length + red.length,
    };
  }

  async function reviews(number: number) {
    let after: string | null = null;
    let pull: PullReviews | undefined;
    const threads: PullReviews['reviewThreads']['nodes'] = [];
    for (let page = 0; page < THREAD_PAGES; page++) {
      const variables = { owner, name, number, after };
      const { json } = await call('POST', '/graphql', { query: QUERY, variables });
      const reply = json as { data?: unknown; errors?: { message?: string }[] };
      if (reply?.errors?.length) throw new Error(reply.errors[0]?.message ?? 'GraphQL error');
      pull = parseReply('GitHub', threadsSchema, reply?.data, 'review list').repository.pullRequest;
      threads.push(...pull.reviewThreads.nodes);
      if (!pull.reviewThreads.pageInfo.hasNextPage) return { pull, threads };
      after = pull.reviewThreads.pageInfo.endCursor;
    }
    throw new Error(`more than ${THREAD_PAGES * 100} review threads`);
  }

  /** Whether an author's words count: a named bot, or a person who can write to the repository. */
  function trust(bots: string[]) {
    const named = new Set(bots.map(botLogin));
    const known = new Map<string, Promise<boolean>>();
    const canWrite = async (login: string) => {
      const path = `/repos/${repo}/collaborators/${encodeURIComponent(login)}/permission`;
      const { json } = await call('GET', path, undefined, true);
      if (json === null) return false;
      const { permission } = parseReply('GitHub', permissionSchema, json, 'permission');
      return permission === 'admin' || permission === 'write';
    };
    return async (author: z.infer<typeof authorSchema>) => {
      if (!author) return false;
      if (author.__typename === 'Bot') return named.has(botLogin(author.login));
      if (author.__typename !== 'User') return false;
      if (!known.has(author.login)) known.set(author.login, canWrite(author.login));
      return known.get(author.login)!;
    };
  }

  async function openComments(number: number, { bots, seen }: FeedbackRequest) {
    const { pull, threads } = await reviews(number);
    const counts = trust(bots);
    const handed = new Set(seen);
    const found: HostComment[] = [];
    for (const r of pull.latestOpinionatedReviews.nodes)
      if (r.state === 'CHANGES_REQUESTED' && !handed.has(r.id) && (await counts(r.author)))
        found.push({
          id: r.id,
          kind: 'changes',
          author: r.author!.login,
          body: cut(r.body, FEEDBACK_BODY_CHARS),
          path: null,
          line: null,
          url: r.url,
          at: r.submittedAt ?? '',
        });
    for (const t of threads) {
      if (t.isResolved) continue;
      const own: HostComment[] = [];
      for (const c of t.comments.nodes)
        if (c.state !== 'PENDING' && (await counts(c.author)))
          own.push({
            id: c.id,
            kind: 'comment',
            author: c.author!.login,
            body: cut(c.body, FEEDBACK_BODY_CHARS),
            path: t.path,
            line: t.line,
            url: c.url,
            at: c.createdAt,
          });
      // An earlier round handed this thread on and nobody has answered since: no second round.
      if (own.some((c) => !handed.has(c.id))) found.push(...own);
    }
    return { url: pull.url, comments: found };
  }

  return async (number: number, sha: string, ask: FeedbackRequest): Promise<FeedbackResult> => {
    const missing: string[] = [];
    const { checks, total } = await failedChecks(sha, missing);
    let open: Awaited<ReturnType<typeof openComments>> | null = null;
    try {
      open = await openComments(number, ask);
    } catch (e) {
      missing.push(`review comments (${reason(e)})`);
    }
    const comments = open?.comments ?? [];
    return {
      url: open?.url ?? `https://github.com/${repo}/pull/${number}`,
      checks,
      comments: comments.slice(0, FEEDBACK_COMMENTS_MAX),
      omitted: total - checks.length + Math.max(0, comments.length - FEEDBACK_COMMENTS_MAX),
      missing,
      blind: !open,
    };
  };
}
