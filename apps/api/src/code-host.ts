import type { TransactionSql } from 'postgres';
import {
  CODE_HOST_CONNECTIONS,
  CODE_HOST_LABEL,
  GITLAB_COM,
  gitlabBase,
  type ChangeRequestRef,
  type CredentialCarrier,
} from '@crewfloor/shared';
import { sql } from './db.js';
import { NotFoundError } from './agents.js';

/** #75: a project's code host connection must hold a GitHub, GitLab or Bitbucket token. */
export async function assertCodeHostConnection(id: string) {
  const [row] = await sql`SELECT kind FROM connections WHERE id=${id}`;
  if (!row) throw new NotFoundError('Connection not found');
  if (!Object.values(CODE_HOST_CONNECTIONS).flat().includes(row.kind))
    throw new Error('Pick a GitHub, GitLab or Bitbucket token connection');
}

/** The base URLs of the GitLab connections: the only self-managed hosts a link may name. */
export async function gitlabBases(tx: TransactionSql) {
  const rows = await tx`SELECT base_url FROM connections
    WHERE kind='gitlab_token' AND base_url IS NOT NULL`;
  return rows.map((r) => String(r.base_url));
}

type Carrier = CredentialCarrier & { baseUrl: string | null };

/** The runner host's own variable, used when the project names no connection (#69). */
const hostVariable = (target: ChangeRequestRef): Carrier => {
  if (target.host === 'github')
    return {
      name: 'Host GITHUB_TOKEN',
      credentialRef: 'GITHUB_TOKEN',
      sealed: null,
      keyId: null,
      baseUrl: null,
    };
  if (target.host === 'gitlab' && (target.baseUrl ?? GITLAB_COM) === GITLAB_COM)
    return {
      name: 'Host GITLAB_TOKEN',
      credentialRef: 'GITLAB_TOKEN',
      sealed: null,
      keyId: null,
      baseUrl: GITLAB_COM,
    };
  if (target.host === 'bitbucket')
    return {
      name: 'Host BITBUCKET_TOKEN',
      credentialRef: 'BITBUCKET_TOKEN',
      sealed: null,
      keyId: null,
      baseUrl: null,
    };
  throw new Error(
    `Pick a ${CODE_HOST_LABEL[target.host]} connection for this project in Settings → Projects`,
  );
};

/**
 * #75: the credential the merge gate sends for a task without a GitHub source: the project's code
 * host connection when it is for the link's host, else the runner host's variable. A GitLab
 * connection must be for the link's own instance, so its token never goes to another server.
 */
export async function codeHostCredential(
  tx: TransactionSql,
  projectId: string,
  target: ChangeRequestRef,
): Promise<Carrier> {
  const [row] =
    await tx`SELECT c.name, c.kind, c.app_id AS "appId", c.credential_ref AS "credentialRef",
      encode(c.sealed_secret,'base64') AS sealed, c.key_id AS "keyId", c.base_url AS "baseUrl",
      c.credential_source AS "credentialSource"
    FROM projects p JOIN connections c ON c.id = p.code_host_connection_id WHERE p.id=${projectId}`;
  if (!row || !CODE_HOST_CONNECTIONS[target.host].includes(row.kind)) return hostVariable(target);
  // #8: the runner mints tokens for a `github_app` carrier, so it keeps its kind and App ID.
  const carrier = { ...row };
  if (target.host !== 'gitlab') return { ...carrier, baseUrl: null } as Carrier;
  const base = gitlabBase(row.baseUrl);
  if (base !== (target.baseUrl ?? GITLAB_COM))
    throw new Error(
      `The merge request is on ${target.baseUrl ?? GITLAB_COM}, but the project's GitLab connection ${row.name} is for ${base}`,
    );
  return { ...carrier, baseUrl: base } as Carrier;
}
