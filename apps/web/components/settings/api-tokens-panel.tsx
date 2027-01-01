'use client';
import { formatDate } from '../../lib/format-date';
import { useCallback, useEffect, useState } from 'react';
import { KeySquare, Plus } from 'lucide-react';
import type { ApiToken, CreatedApiToken } from '@crewfloor/shared';
import { Skeleton } from '../ui/skeleton';
import { Empty, PanelHeading } from '../shell/common';
import { relative } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { CreateTokenDialog, ShownOnceDialog } from './api-token-dialog';
import { tokenStatus } from './api-tokens';

const day = (iso: string | null) => (iso ? formatDate(iso) : 'Never');

/** Personal tokens for the REST API (#83) and the `/mcp` endpoint (#177). */
export function ApiTokensPanel() {
  const { request, act } = useWorkspace();
  const [rows, setRows] = useState<ApiToken[] | null>(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreatedApiToken | null>(null);
  const load = useCallback(
    () =>
      request('/api-tokens').then(
        (data: ApiToken[]) => {
          setRows(data);
          setError('');
        },
        (e: Error) => setError(e.message),
      ),
    [request],
  );
  useEffect(() => void load(), [load]);
  const revoke = (t: ApiToken) => {
    if (confirm(`Revoke ${t.name}? Agents using it lose access on their next call.`))
      void act(async () => {
        await request(`/api-tokens/${t.id}`, undefined, 'DELETE');
        await load();
      }, 'Token revoked');
  };
  return (
    <section className="panel">
      <PanelHeading
        title="API tokens"
        count={rows?.length}
        right={
          <button className="text-button teal" onClick={() => setCreating(true)}>
            <Plus size={14} /> Create token
          </button>
        }
      />
      {error && <p className="error-text px-3">{error}</p>}
      {!rows && !error && <Skeleton label="Loading tokens" className="mx-3 mb-3 h-8" />}
      {rows && !rows.length && (
        <Empty
          icon={KeySquare}
          title="No API tokens"
          description="Create one to call the Crewfloor REST API from scripts, or to connect Claude Code, Codex or Cursor over MCP."
        />
      )}
      {!!rows?.length && (
        <div className="table-scroll">
          <table className="run-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Token</th>
                <th>Scopes</th>
                <th>Last used</th>
                <th>Expires</th>
                <th>Status</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => {
                const status = tokenStatus(t);
                return (
                  <tr key={t.id} data-testid="api-token-row">
                    <td>{t.name}</td>
                    <td className="font-mono nowrap">{t.prefix}…</td>
                    <td className="font-mono">{t.scopes.join(', ')}</td>
                    <td className="nowrap">{t.lastUsedAt ? relative(t.lastUsedAt) : 'Never'}</td>
                    <td className="nowrap">{day(t.expiresAt)}</td>
                    <td>
                      <span className={`badge ${status === 'active' ? 'ready' : ''}`}>
                        <span />
                        {status}
                      </span>
                    </td>
                    <td>
                      {status === 'active' && (
                        <button className="text-button" onClick={() => revoke(t)}>
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="panel-footer">
        <p>
          Send a token as <code>Authorization: Bearer …</code> to the REST API (<code>/api/v1</code>
          , see docs/API.md) or to <code>/mcp</code>. Tokens cannot manage tokens, members, sign-in
          or backups.
        </p>
      </div>
      <CreateTokenDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(t) => {
          setCreated(t);
          void load();
        }}
      />
      <ShownOnceDialog created={created} onClose={() => setCreated(null)} />
    </section>
  );
}
