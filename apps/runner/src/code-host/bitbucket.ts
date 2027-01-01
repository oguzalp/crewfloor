import { z } from 'zod';
import { parseReply, safeJson, send } from '../tracker-http.js';
import type { CodeHost } from './types.js';

export const BITBUCKET_API = 'https://api.bitbucket.org/2.0';

const pullSchema = z
  .object({
    id: z.number(),
    title: z.string(),
    description: z.string().nullable().optional(),
    state: z.enum(['OPEN', 'MERGED', 'DECLINED', 'SUPERSEDED']),
    source: z.object({ commit: z.object({ hash: z.string() }).passthrough() }).passthrough(),
    merge_commit: z.object({ hash: z.string() }).passthrough().nullable().optional(),
    updated_on: z.string().optional(),
    links: z
      .object({ html: z.object({ href: z.string() }) })
      .passthrough()
      .optional(),
  })
  .passthrough();
const statusesSchema = z.object({
  values: z.array(
    z.object({ key: z.string(), name: z.string().nullable().optional(), state: z.string() }),
  ),
});
const listSchema = z.object({ values: z.array(pullSchema) });
const repoSchema = z
  .object({ mainbranch: z.object({ name: z.string() }).passthrough() })
  .passthrough();
const sourceSchema = z.object({
  values: z.array(
    z
      .object({
        id: z.number(),
        source: z
          .object({ repository: z.object({ full_name: z.string() }).passthrough().nullish() })
          .passthrough(),
      })
      .passthrough(),
  ),
});
const openedSchema = z.object({ id: z.number() }).passthrough();
const taskSchema = z
  .object({ task_status: z.string(), merge_result: pullSchema.optional() })
  .passthrough();

const STRATEGY = { squash: 'squash', merge: 'merge_commit' } as const;
const RED = new Set(['FAILED', 'STOPPED']);
const POLLS = 10;
const POLL_MS = 3000;

type Reply = { status: number; json: unknown; location: string | null };

/** One Bitbucket Cloud REST call with a Bearer token; only to api.bitbucket.org, no redirects. */
function bitbucketCall(token: string, request: typeof fetch) {
  return async function call(method: string, url: string, body?: unknown): Promise<Reply> {
    if (!url.startsWith(`${BITBUCKET_API}/`)) throw new Error('Bitbucket URL outside the API');
    const label = `${method} ${new URL(url).pathname.replace('/2.0', '')}`;
    const response = await send(
      'Bitbucket',
      request,
      url,
      {
        method,
        redirect: 'manual',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          'User-Agent': 'crewfloor',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      label,
    );
    const json = safeJson(await response.text().catch(() => ''));
    if (!response.ok) {
      const error = z.object({ error: z.object({ message: z.string() }) }).safeParse(json).data;
      const message = error?.error.message ?? '';
      throw new Error(`Bitbucket ${response.status} for ${label}: ${message.slice(0, 200)}`);
    }
    return { status: response.status, json, location: response.headers.get('location') };
  };
}

/** #76: Bitbucket Cloud behind the code host interface (REST 2.0, Bearer API or access token). */
export function bitbucketHost(
  workspace: string,
  slug: string,
  token: string,
  request: typeof fetch = fetch,
  wait = (ms: number) => new Promise((r) => setTimeout(r, ms)),
): CodeHost {
  const call = bitbucketCall(token, request);
  const repo = `${BITBUCKET_API}/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(slug)}`;
  const pr = async (number: number) =>
    parseReply(
      'Bitbucket',
      pullSchema,
      (await call('GET', `${repo}/pullrequests/${number}`)).json,
      'pull request',
    );
  /** A 202 merge: poll its task-status URL until it ends or the polls run out. */
  const finish = async (location: string | null) => {
    if (!location?.startsWith(`${BITBUCKET_API}/`))
      throw new Error('Bitbucket accepted the merge without a status URL; try again');
    for (let i = 0; i < POLLS; i++) {
      await wait(POLL_MS);
      const task = parseReply(
        'Bitbucket',
        taskSchema,
        (await call('GET', location)).json,
        'merge status',
      );
      if (task.task_status === 'SUCCESS' && task.merge_result?.merge_commit)
        return task.merge_result.merge_commit.hash;
      if (task.task_status !== 'PENDING')
        throw new Error(`Bitbucket merge ended ${task.task_status}`);
    }
    throw new Error('The merge is still running on Bitbucket; try again in a minute');
  };
  return {
    kind: 'bitbucket',
    methods: ['squash', 'merge'],
    shaGuard: false,
    async pull(number) {
      const p = await pr(number);
      return {
        state: p.state === 'OPEN' ? 'open' : 'closed',
        merged: p.state === 'MERGED',
        mergeSha: p.merge_commit?.hash ?? null,
        headSha: p.source.commit.hash,
      };
    },
    async checks(sha, required) {
      // shortcut: first 100 build statuses only; page if a commit ever has more.
      const url = `${repo}/commit/${sha}/statuses?pagelen=100`;
      const { values } = parseReply(
        'Bitbucket',
        statusesSchema,
        (await call('GET', url)).json,
        'statuses',
      );
      const ran = new Set(values.flatMap((x) => [x.key, x.name ?? x.key]));
      const label = (x: (typeof values)[number]) => x.name || x.key;
      return {
        missing: required.filter((n) => !ran.has(n)),
        bad: values.filter((x) => RED.has(x.state)).map(label),
        pending: values.filter((x) => x.state !== 'SUCCESSFUL' && !RED.has(x.state)).map(label),
      };
    },
    async merge(number, method) {
      try {
        const reply = await call('POST', `${repo}/pullrequests/${number}/merge`, {
          type: 'pullrequest',
          merge_strategy: STRATEGY[method as keyof typeof STRATEGY],
        });
        if (reply.status === 202) return await finish(reply.location);
        const merged = parseReply('Bitbucket', pullSchema, reply.json, 'merge result');
        return merged.merge_commit?.hash ?? merged.source.commit.hash;
      } catch (e) {
        if (e instanceof Error && / 4\d\d for POST /.test(e.message))
          throw new Error(
            `Bitbucket cannot merge #${number} yet (approvals, conflicts or merge checks): ${e.message.replace(/^Bitbucket \d+ for [^:]+: /, '')}`,
            { cause: e },
          );
        throw e;
      }
    },
    async comment(number, body) {
      await call('POST', `${repo}/pullrequests/${number}/comments`, { content: { raw: body } });
    },
    async defaultBranch() {
      const { json } = await call('GET', repo);
      return parseReply('Bitbucket', repoSchema, json, 'repository').mainbranch.name;
    },
    async openFrom(branch) {
      const q = `state="OPEN" AND source.branch.name=${JSON.stringify(branch)}`;
      const { json } = await call('GET', `${repo}/pullrequests?q=${encodeURIComponent(q)}`);
      const { values } = parseReply('Bitbucket', sourceSchema, json, 'pull requests');
      // A fork's branch can have the same name.
      const own = `${workspace}/${slug}`.toLowerCase();
      return values.find((p) => p.source.repository?.full_name.toLowerCase() === own)?.id ?? null;
    },
    async open({ branch, base, title, body }) {
      const { json } = await call('POST', `${repo}/pullrequests`, {
        title,
        description: body,
        source: { branch: { name: branch } },
        destination: { branch: { name: base } },
      });
      return parseReply('Bitbucket', openedSchema, json, 'new pull request').id;
    },
    /** The earliest merged pull request since this one, titled `Revert "<title>"` or naming `#n`. */
    async findRevert(number) {
      const original = await pr(number);
      if (original.state !== 'MERGED' || !original.updated_on) return null;
      const q = encodeURIComponent(`state="MERGED" AND updated_on > ${original.updated_on}`);
      // shortcut: 50 merged pull requests updated since; page if a repository merges more between checks.
      const url = `${repo}/pullrequests?state=MERGED&q=${q}&sort=updated_on&pagelen=50`;
      const { values } = parseReply(
        'Bitbucket',
        listSchema,
        (await call('GET', url)).json,
        'pull requests',
      );
      const title = `Revert "${original.title}"`;
      const names = new RegExp(`(^|[^\\w/])#${number}\\b`);
      return (
        values
          .filter(
            (p) =>
              p.id !== number && (p.title.startsWith(title) || names.test(p.description ?? '')),
          )
          .sort((a, b) => (a.updated_on ?? '').localeCompare(b.updated_on ?? ''))[0]?.links?.html
          .href ?? null
      );
    },
  };
}
