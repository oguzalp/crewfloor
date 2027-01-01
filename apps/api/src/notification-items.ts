import type { Fragment, Sql, TransactionSql } from 'postgres';
import {
  approvalTitle,
  notificationName,
  notificationTask,
  quietFor,
  type NotificationEvent,
  type NotificationItem,
} from '@crewfloor/shared';
import { sql } from './db.js';

type Row = {
  id: string;
  run_id: string | null;
  at: Date;
  agent: string | null;
  task: string | null;
};
/** `new`: not filed for this webhook yet; `pending`: filed, not sent. */
type Filed = { channelId: string; state: 'new' | 'pending' };
type Only = (event: NotificationEvent, id: Fragment) => Fragment;

const base = (event: NotificationEvent, row: Row) => ({
  event,
  id: row.id,
  agent: row.agent && notificationName(row.agent),
  task: row.task && notificationTask(row.task),
  at: row.at.toISOString(),
});

/**
 * #179: what a person should hear about since `since`, oldest first. An item that no longer holds
 * (an answered request) is not in the answer, so asking again right before sending drops it. It
 * reads the tables the work itself is kept in, so no place that asks a person can be forgotten.
 */
export async function notificationItems(
  db: Sql | TransactionSql,
  events: NotificationEvent[],
  since: Date | string,
  filed?: Filed,
): Promise<NotificationItem[]> {
  const only: Only = (event, id) => {
    if (!filed) return db``;
    const rows = db`SELECT 1 FROM notification_deliveries d
      WHERE d.channel_id=${filed.channelId} AND d.event=${event} AND d.item_id=${id}`;
    return filed.state === 'new'
      ? db`AND NOT EXISTS (${rows})`
      : db`AND EXISTS (${rows} AND d.state='pending')`;
  };
  const items: NotificationItem[] = [];
  if (events.includes('needs_you')) {
    const rows = await db<(Row & { request: Record<string, unknown> })[]>`
      SELECT a.id, a.run_id, a.created_at AS at, a.request, g.name AS agent, t.title AS task
      FROM approvals a JOIN runs r ON r.id = a.run_id
      LEFT JOIN agents g ON g.id = r.agent_id LEFT JOIN tasks t ON t.id = r.task_id
      WHERE a.decision IS NULL AND a.created_at > ${since} ${only('needs_you', db`a.id`)}`;
    for (const row of rows)
      items.push({
        ...base('needs_you', row),
        title: approvalTitle(row.request, row.agent),
        path: `/runs/${row.run_id}?approvals=1`,
      });
    items.push(...(await planItems(db, since, only)));
    items.push(...(await quietItems(db, since, only)));
  }
  const ended = (event: 'run_failed' | 'run_done', statuses: string[]) => {
    // A failure that already became a card is told once, as the card.
    const carded = events.includes('needs_you')
      ? db`AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.run_id = r.id
          AND a.request->>'kind' = 'workflow' AND a.created_at >= r.updated_at - interval '1 second')`
      : db``;
    // #188: a plan that waits is told as its card, not as a finished run.
    const planned = events.includes('needs_you')
      ? db`AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.run_id = r.id
          AND a.request->>'kind' = 'plan')
        AND NOT EXISTS (SELECT 1 FROM ceo_plans c WHERE c.run_id = r.id
          AND c.status IN ('proposed', 'blocked'))`
      : db``;
    // Steps that open or merge a pull request have no agent: they end in a card or move on by themselves. A workflow that
    // waits for checks or a provider limit tries again on its own.
    return db<(Row & { status: string })[]>`
      SELECT r.id, r.id AS run_id, r.updated_at AS at, r.status, g.name AS agent, t.title AS task
      FROM runs r LEFT JOIN agents g ON g.id = r.agent_id LEFT JOIN tasks t ON t.id = r.task_id
      WHERE r.status IN ${db(statuses)} AND r.updated_at > ${since} AND r.updated_at <= now()
        AND r.updated_at > now() - interval '1 day' AND r.archived_at IS NULL
        AND NOT r.input ?| array['merge', 'openPull']
        AND NOT EXISTS (SELECT 1 FROM workflow_instances i WHERE i.current_run_id = r.id
          AND i.status = 'waiting' AND i.reason IN ('checks', 'provider_limit'))
        ${event === 'run_failed' ? carded : planned} ${only(event, db`r.id`)}`;
  };
  for (const event of ['run_failed', 'run_done'] as const) {
    if (!events.includes(event)) continue;
    const rows = await ended(
      event,
      event === 'run_failed' ? ['failed', 'interrupted'] : ['completed'],
    );
    for (const row of rows) {
      const whose = row.agent ? `${notificationName(row.agent)}: run` : 'A run';
      const how = { failed: 'failed', interrupted: 'was interrupted' }[row.status] ?? 'finished';
      items.push({ ...base(event, row), title: `${whose} ${how}`, path: `/runs/${row.id}` });
    }
  }
  if (events.includes('workflow_done')) {
    const rows = await db<(Row & { workflow: string; workflow_id: string })[]>`
      SELECT i.id, i.current_run_id AS run_id, i.updated_at AS at, NULL AS agent, t.title AS task,
        w.name AS workflow, w.id AS workflow_id
      FROM workflow_instances i JOIN workflows w ON w.id = i.workflow_id JOIN tasks t ON t.id = i.task_id
      WHERE i.status = 'done' AND i.updated_at > ${since}
        AND i.updated_at > now() - interval '1 day' ${only('workflow_done', db`i.id`)}`;
    for (const row of rows)
      items.push({
        ...base('workflow_done', row),
        title: `Workflow “${notificationName(row.workflow)}” finished`,
        path: row.run_id ? `/runs/${row.run_id}` : `/workflows/${row.workflow_id}`,
      });
  }
  return items.sort((a, b) => a.at.localeCompare(b.at));
}

/** CEO plans that wait for a person; the link opens the chat they came from, else the Office. */
async function planItems(
  db: Sql | TransactionSql,
  since: Date | string,
  only: Only,
): Promise<NotificationItem[]> {
  const rows = await db<(Row & { chat: string | null; asks: boolean; blocked: boolean })[]>`
    SELECT c.id, c.run_id, c.created_at AS at, g.name AS agent, NULL AS task,
      r.conversation_id AS chat, jsonb_array_length(c.questions) > 0 AS asks,
      c.status = 'blocked' AS blocked
    FROM ceo_plans c LEFT JOIN runs r ON r.id = c.run_id LEFT JOIN agents g ON g.id = r.agent_id
    WHERE c.status IN ('proposed', 'blocked') AND c.created_at > ${since}
      AND c.created_at > now() - interval '1 day' ${only('needs_you', db`c.id`)}`;
  return rows.map((row) => {
    const who = row.agent ? notificationName(row.agent) : 'The CEO';
    const what = row.blocked
      ? 'could not plan the new project'
      : row.asks
        ? 'has a question'
        : 'has a plan ready for you';
    return {
      ...base('needs_you', row),
      title: `${who} ${what}`,
      path: `${row.chat ? `/chat/${row.chat}` : '/office'}?approvals=1`,
    };
  });
}

/**
 * #189: quiet runs, and one item for each runner that is offline while work waits for it. The ids
 * are made from the last sign of life, so each silence and each outage is told once.
 */
async function quietItems(
  db: Sql | TransactionSql,
  since: Date | string,
  only: Only,
): Promise<NotificationItem[]> {
  const quietId = db`md5(r.id::text || extract(epoch FROM r.quiet_since)::text)::uuid`;
  const quiet = await db<(Row & { quiet_since: Date })[]>`
    SELECT ${quietId} AS id, r.id AS run_id, r.quiet_at AS at, r.quiet_since, g.name AS agent, t.title AS task
    FROM runs r LEFT JOIN agents g ON g.id = r.agent_id LEFT JOIN tasks t ON t.id = r.task_id
    WHERE r.status = 'running' AND r.quiet_at > ${since} AND r.quiet_at > now() - interval '1 day'
      ${only('needs_you', quietId)}`;
  const outages = await db<(Row & { runner: string | null; waiting: number })[]>`
    SELECT o.*, NULL AS run_id, NULL AS agent, NULL AS task FROM (
      SELECT md5(n.id::text || coalesce(extract(epoch FROM n.last_seen_at)::text, ''))::uuid AS id,
        min(r.quiet_at) AS at, count(*)::int AS waiting,
        CASE WHEN n.is_default THEN NULL ELSE n.name END AS runner
      FROM runs r JOIN projects p ON p.id = r.project_id JOIN runners n ON n.id = p.runner_id
      WHERE r.status = 'queued' AND r.reason = 'runner_offline'
      GROUP BY n.id) o
    WHERE o.at > ${since} AND o.at > now() - interval '1 day' ${only('needs_you', db`o.id`)}`;
  return [
    ...quiet.map((row) => ({
      ...base('needs_you', row),
      title: `${row.agent ? notificationName(row.agent) : 'A run'}: no activity for ${quietFor(row.quiet_since)}`,
      path: `/runs/${row.run_id}`,
    })),
    ...outages.map((row) => ({
      ...base('needs_you', row),
      title: `${row.runner ? `Runner “${notificationName(row.runner)}”` : 'The host runner'} is offline: ${
        row.waiting === 1 ? '1 run waits' : `${row.waiting} runs wait`
      }`,
      path: '/runs',
    })),
  ];
}

/** Files each new item once for a webhook, or for every webhook that is on. */
export async function fileItems(channelId?: string) {
  const channels = await sql<{ id: string; events: NotificationEvent[]; active_since: string }[]>`
    SELECT id, events, active_since::text FROM notification_channels
    WHERE enabled ${channelId ? sql`AND id=${channelId}` : sql``}`;
  for (const x of channels) {
    const items = await notificationItems(sql, x.events, x.active_since, {
      channelId: x.id,
      state: 'new',
    });
    if (!items.length) continue;
    const rows = items.map((i) => ({ channel_id: x.id, event: i.event, item_id: i.id }));
    // The webhook can be deleted in between; its items then have nowhere to go.
    await sql`INSERT INTO notification_deliveries ${sql(rows)} ON CONFLICT DO NOTHING`.catch(
      (e) => {
        if (e.code !== '23503') throw e;
      },
    );
  }
}
