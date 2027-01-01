import { z } from 'zod';
import { CODE_HOST_LABEL, GITLAB_COM, codeHostSchema, gitlabBase } from './code-host';
import { mergeCommandSchema, type Outcome, type Target, type Transition } from './workflows';

// Bitbucket takes 32,768 characters, GitHub 65,536, GitLab a million.
export const REVIEW_COMMENT_MAX = 30_000;

/** #276: one comment on a pull or merge request; the runner resolves the token on the host. */
export const commentCommandSchema = mergeCommandSchema
  .pick({
    runId: true,
    host: true,
    baseUrl: true,
    owner: true,
    repo: true,
    number: true,
    connection: true,
    worktree: true,
    checkRemote: true,
  })
  .extend({ body: z.string().min(1).max(REVIEW_COMMENT_MAX) });
export type CommentCommand = z.infer<typeof commentCommandSchema>;

type Step = { name: string; targetKind: string; transition: Transition };

/**
 * #276: whether a step judges the pull request: it reports a status, and failed work goes back to
 * an earlier step or success leads to the merge step (a branch step in between counts).
 */
export function isReviewStep(steps: readonly Step[], name: string) {
  const byName = new Map(steps.map((x) => [x.name, x]));
  const t = byName.get(name)?.transition;
  const success = t?.on_outcome?.success ?? t?.on_verdict?.pass;
  const failed = t?.on_outcome?.failed ?? t?.on_verdict?.fail;
  if (!success || !failed) return false;
  if ('back' in failed) return true;
  const merges = (target: Target, seen: string[] = []): boolean => {
    const next = 'step' in target ? byName.get(target.step) : undefined;
    if (!next || seen.includes(next.name)) return false;
    if (next.targetKind === 'merge_gate') return true;
    const label = next.targetKind === 'branch' && next.transition.on_label;
    return !!label && [label.yes, label.no].some((x) => merges(x, [...seen, next.name]));
  };
  return merges(success);
}

const INVISIBLE = '\u200b';
/**
 * Agent text as a host may show it: an `@name` outside code notifies nobody, and no line starts
 * with a command (`/merge` in a GitLab comment merges).
 */
export const hostSafeText = (text: string) =>
  text
    .split(/(^```[\s\S]*?^```|`[^`\n]+`)/m)
    .map((part, i) => (i % 2 ? part : part.replace(/(^|[^\w@])@(?=[\w{])/g, `$1@${INVISIBLE}`)))
    .join('')
    .replace(/^([^\S\n]*)\/(?=[a-z])/gim, `$1${INVISIBLE}/`);

/** The comment for one finished review: the verdict first, then what each reviewer wrote. */
export function reviewCommentBody(
  step: string,
  outcome: Exclude<Outcome, 'blocked'>,
  parts: { by: string | null; text: string }[],
) {
  const head = `### ${step}: ${outcome === 'success' ? 'passed' : 'needs work'}`;
  const text = [
    head,
    ...parts.map((p) => [p.by && `**${p.by}**`, p.text].filter(Boolean).join('\n\n')),
  ]
    .filter(Boolean)
    .join('\n\n');
  const foot = '\n\n_Posted by Crewfloor_';
  const cut = '\n\n… (shortened; the run in Crewfloor has all of it)';
  const safe = hostSafeText(text);
  const room = REVIEW_COMMENT_MAX - foot.length;
  return (safe.length > room ? safe.slice(0, room - cut.length) + cut : safe) + foot;
}

/** #276: where a project's `origin` is, and whether the runner host has a token for it. */
export const projectRemoteSchema = z.object({
  projectId: z.guid(),
  // Null: no `origin`. Any other server name (a self-managed GitLab, an ssh alias) has no `host`.
  server: z.string().max(255).nullable(),
  host: codeHostSchema.nullable(),
  // `owner/repo` in lower case on a known host.
  path: z.string().max(500).nullable(),
  hostToken: z.boolean(),
});
export type ProjectRemote = z.infer<typeof projectRemoteSchema>;

const HOST_OF: Record<string, string> = {
  github_token: 'github',
  github_app: 'github',
  gitlab_token: 'gitlab',
  bitbucket_token: 'bitbucket',
};

/**
 * #276: why a step that opens or merges a pull request of this project cannot work, or null. `connection` is the project's code
 * host connection; `githubSources` the `owner/repo` of GitHub task sources with their own one.
 */
export function mergeProblem(
  remote: ProjectRemote | undefined,
  connection: { kind: string; baseUrl: string | null } | null,
  githubSources: readonly string[] = [],
  // #279: the first step that needs the host: the one that merges, or the one that opens.
  step: 'merge' | 'open' = 'merge',
): string | null {
  const stops = `The step that ${step === 'open' ? 'opens' : 'merges'} the pull request will stop`;
  // Not measured yet: nothing to claim.
  if (!remote) return null;
  if (!remote.server) return `${stops}: this project has no Git remote named origin.`;
  const kind = connection ? HOST_OF[connection.kind] : undefined;
  const gitlab = kind === 'gitlab' && new URL(gitlabBase(connection!.baseUrl) ?? GITLAB_COM);
  if (gitlab && gitlab.hostname === remote.server) return null;
  if (!remote.host)
    return `${stops}: this project's origin is on ${remote.server}. For a self-managed GitLab, pick its connection as the project's code host connection.`;
  if (kind === remote.host && kind !== 'gitlab') return null;
  // The gate refuses a GitLab connection of another server instead of using the host's token.
  if (remote.hostToken && !gitlab) return null;
  if (remote.host === 'github' && remote.path && githubSources.includes(remote.path)) return null;
  const label = CODE_HOST_LABEL[remote.host];
  return `${stops}: there is no ${label} token for this project. Pick a ${label} connection as its code host connection, or add a token on the runner.`;
}
