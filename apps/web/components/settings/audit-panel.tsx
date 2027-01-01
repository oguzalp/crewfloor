'use client';
import { formatDateTime } from '../../lib/format-date';
import { useCallback, useEffect, useState } from 'react';
import { ScrollText } from 'lucide-react';
import type { AuditEntry } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Skeleton } from '../ui/skeleton';
import { Empty, PanelHeading } from '../shell/common';
import { useWorkspace } from '../shell/workspace';

const PAGE = 100;

/** Successful writes by signed-in members (#66), newest first; "Load older" pages back. */
export function AuditPanel() {
  const { request, setError } = useWorkspace();
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [more, setMore] = useState(false);
  const load = useCallback(
    (before?: number) =>
      request(`/audit?limit=${PAGE}${before ? `&before=${before}` : ''}`).then(
        (page: AuditEntry[]) => {
          setEntries((old) => (before ? [...(old ?? []), ...page] : page));
          setMore(page.length === PAGE);
        },
        (e: Error) => setError(e.message),
      ),
    [request, setError],
  );
  useEffect(() => void load(), [load]);
  return (
    <section className="panel">
      <PanelHeading title="Audit log" />
      {!entries && <Skeleton label="Loading audit log" className="mx-3 mb-3 h-8" />}
      {entries && !entries.length && (
        <Empty
          icon={ScrollText}
          title="No changes yet"
          description="Writes by members show here."
        />
      )}
      {!!entries?.length && (
        <div className="table-scroll">
          <table className="run-table">
            <thead>
              <tr>
                <th>When</th>
                <th>Member</th>
                <th>Request</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id} data-testid="audit-row">
                  <td className="nowrap">{formatDateTime(e.createdAt)}</td>
                  <td>
                    {e.username}
                    {e.apiToken && (
                      <span className="block text-xs text-muted">via token {e.apiToken.name}</span>
                    )}
                  </td>
                  <td className="font-mono">
                    {e.method} {e.path}
                  </td>
                  <td>{e.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {more && entries && (
        <div className="panel-footer">
          <Button variant="outline" size="sm" onClick={() => void load(entries.at(-1)!.id)}>
            Load older
          </Button>
        </div>
      )}
    </section>
  );
}
