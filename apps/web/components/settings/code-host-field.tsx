'use client';
import { useWorkspace } from '../shell/workspace';
import { SelectField } from '../ui/select-field';

type Row = Record<string, any>;

/** The connection kinds a project can use for its code host, with their names. */
export const CODE_HOST_KINDS: Record<string, string> = {
  github_token: 'GitHub',
  github_app: 'GitHub App',
  gitlab_token: 'GitLab',
  bitbucket_token: 'Bitbucket',
};

/**
 * #75, #76: the GitHub, GitLab or Bitbucket token connection the merge gate uses for this project's pull and
 * merge requests (a task from a GitHub source keeps using its own connection).
 */
export function CodeHostField({
  project: p,
  save,
}: {
  project: Row;
  save: (body: Row, message?: string) => unknown;
}) {
  const { snapshot } = useWorkspace();
  const options = snapshot.connections.filter((c: Row) => c.kind in CODE_HOST_KINDS);
  return (
    <label className="field">
      Code host connection
      <SelectField
        aria-label={`Code host connection for ${p.name}`}
        value={p.codeHostConnectionId ?? ''}
        onChange={(e) =>
          void save({ codeHostConnectionId: e.target.value || null }, 'Code host connection saved')
        }
      >
        <option value="">
          Runner host variable (GITHUB_TOKEN, BITBUCKET_TOKEN, or GITLAB_TOKEN for gitlab.com)
        </option>
        {options.map((c: Row) => (
          <option key={c.id} value={c.id}>
            {CODE_HOST_KINDS[c.kind]}: {c.name}
            {c.kind === 'gitlab_token' && c.baseUrl ? ` (${c.baseUrl})` : ''}
          </option>
        ))}
      </SelectField>
      <span className="text-xs text-muted-foreground">
        The merge step uses this token for pull requests (GitHub, Bitbucket Cloud) or merge requests
        (GitLab, also self-managed). Tasks from a GitHub source keep their own connection.
      </span>
    </label>
  );
}
