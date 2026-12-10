'use client';
import { useEffect, useState } from 'react';
import { ListChecks, Plus, ShieldCheck } from 'lucide-react';
import { Empty, PanelHeading } from '../shell/common';
import { relative } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { TrackerWizard } from './tracker-wizard/tracker-wizard';
import { WebhookDialog, WebhookSummary, type WebhookSource } from './webhook-dialog';

type Row = Record<string, any>;

const kindLabels: Record<string, string> = {
  github: 'GitHub',
  linear: 'Linear',
  jira: 'Jira',
  asana: 'Asana',
  notion: 'Notion',
};
/** One line naming what a source imports. */
function scope(source: Row) {
  const c = source.config ?? {};
  if (source.kind === 'jira') return `${c.site} · ${c.projectKey}`;
  if (source.kind === 'asana')
    return [`project ${c.projectGid}`, c.section, c.tag && `#${c.tag}`].filter(Boolean).join(' · ');
  if (source.kind === 'notion')
    return [
      `database ${c.databaseId}`,
      c.filterProperty && `${c.filterProperty} = ${c.filterValue}`,
    ]
      .filter(Boolean)
      .join(' · ');
  if (source.kind === 'github') return `${c.owner}/${c.repo}`;
  if (source.kind === 'linear') return `team ${c.teamKey}`;
  return '';
}

/** Tracker task sources with their last sync and last error, added and edited in one wizard. */
export function TrackersPanel() {
  const { request, setError, act } = useWorkspace();
  const [sources, setSources] = useState<Row[]>([]);
  const [reload, setReload] = useState(0);
  // `source: null` adds one; no object means the wizard is closed.
  const [wizard, setWizard] = useState<{ source: Row | null } | null>(null);
  const [webhook, setWebhook] = useState<Row | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  useEffect(() => {
    request('/task-sources')
      .then((rows: Row[]) => setSources(rows.filter((x) => x.kind !== 'local')))
      .catch((e: Error) => setError(e.message));
  }, [request, setError, reload]);
  // Follows a due or running sync until its time or error is in.
  useEffect(() => {
    if (!sources.some((s) => s.syncing)) return;
    const timer = setTimeout(() => setReload((n) => n + 1), 2000);
    return () => clearTimeout(timer);
  }, [sources]);
  const syncNow = (id: string) =>
    act(async () => {
      await request(`/task-sources/${id}/sync-now`, {});
      setReload((n) => n + 1);
    });
  // #287: archive keeps the imported tasks; delete is refused by the API while anything uses it.
  const archive = (s: Row, archived: boolean) => {
    if (
      archived &&
      !confirm(`Archive ${s.name}? Sync, webhooks and status write-back stop; its tasks stay.`)
    )
      return;
    void act(
      async () => {
        await request(`/task-sources/${s.id}/${archived ? 'archive' : 'unarchive'}`, {});
        setReload((n) => n + 1);
      },
      archived ? `${s.name} archived` : `${s.name} restored`,
    );
  };
  const remove = (s: Row) => {
    if (!confirm(`Delete ${s.name}? Only a tracker with no imported tasks can be deleted.`)) return;
    void act(async () => {
      await request(`/task-sources/${s.id}`, undefined, 'DELETE');
      setReload((n) => n + 1);
    }, `${s.name} deleted`);
  };
  const archivedCount = sources.filter((s) => s.archivedAt).length;
  const shown = sources.filter((s) => showArchived || !s.archivedAt);
  const retry = (id: string) =>
    act(async () => {
      await request(`/task-sources/${id}/retry-pushes`, {});
      setReload((n) => n + 1);
    }, 'Retry requested');
  return (
    <section className="panel">
      <PanelHeading
        title="Trackers"
        count={sources.length - archivedCount}
        right={
          <span className="flex items-center gap-3">
            {archivedCount > 0 && (
              <button className="text-button" onClick={() => setShowArchived((v) => !v)}>
                {showArchived ? 'Hide archived' : `Show archived (${archivedCount})`}
              </button>
            )}
            <button className="text-button teal" onClick={() => setWizard({ source: null })}>
              <Plus size={14} /> Add tracker
            </button>
          </span>
        }
      />
      {shown.length ? (
        <div className="provider-settings">
          {shown.map((s) => (
            <div className="provider-setting" key={s.id} data-testid="tracker-row">
              <ListChecks size={20} />
              <div>
                <h3>{s.name}</h3>
                <p>{scope(s)}</p>
                <small>{s.syncedAt ? `Synced ${relative(s.syncedAt)}` : 'Not synced yet'}</small>
                {s.syncing && <small role="status"> · Syncing…</small>}
                {s.lastError && <small className="error-text"> · {s.lastError}</small>}
                {s.failedPushes > 0 && (
                  <small className="error-text">
                    {' '}
                    · {s.failedPushes} not sent: {s.failedPushError}
                  </small>
                )}
                <WebhookSummary source={s as WebhookSource} />
                <div className="project-actions">
                  {s.archivedAt ? (
                    <>
                      <small>Archived · not syncing</small>
                      <button className="text-button" onClick={() => archive(s, false)}>
                        Restore
                      </button>
                      <button className="text-button" onClick={() => remove(s)}>
                        Delete
                      </button>
                    </>
                  ) : (
                    <>
                      <button className="text-button" onClick={() => setWizard({ source: s })}>
                        Edit
                      </button>
                      <button className="text-button" onClick={() => void syncNow(s.id)}>
                        Sync now
                      </button>
                      <button className="text-button" onClick={() => archive(s, true)}>
                        Archive
                      </button>
                      <button className="text-button" onClick={() => remove(s)}>
                        Delete
                      </button>
                    </>
                  )}
                  {s.webhookUrl && (
                    <button className="text-button" onClick={() => setWebhook(s)}>
                      Set secret
                    </button>
                  )}
                  {s.failedPushes > 0 && (
                    <button className="text-button" onClick={() => void retry(s.id)}>
                      Retry
                    </button>
                  )}
                </div>
              </div>
              <span className={`badge source-${s.kind}`}>{kindLabels[s.kind] ?? s.kind}</span>
            </div>
          ))}
        </div>
      ) : (
        <Empty
          icon={ListChecks}
          title="No trackers yet"
          description="A tracker imports issues as tasks and keeps their status in step."
        />
      )}
      <div className="panel-footer">
        <ShieldCheck size={14} /> Tokens stay in the host .env behind a connection.
      </div>
      {webhook && (
        <WebhookDialog
          source={webhook as WebhookSource}
          onClose={() => setWebhook(null)}
          onSaved={() => setReload((n) => n + 1)}
        />
      )}
      {wizard && (
        <TrackerWizard
          source={wizard.source}
          onClose={() => setWizard(null)}
          onSaved={() => setReload((n) => n + 1)}
        />
      )}
    </section>
  );
}
