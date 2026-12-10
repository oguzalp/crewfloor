import type { DoctorRun } from '@crewfloor/shared';
import { sql } from './db.js';

type Row = Omit<DoctorRun, 'tools'> & { id: string; agentId: string; eventsKept: boolean };
type ToolRow = { runId: string; calls: number; mcpServers: string[]; skills: string[] };

/**
 * Each active agent's last completed runs on its current runtime, newest first (#145b). Reads only;
 * a failed query propagates to errorHandler.
 */
export async function runHistory(window: number) {
  const runs = await sql<Row[]>`
    WITH retention AS (
      SELECT coalesce((SELECT (value->>'days')::int FROM settings WHERE key='retention'), 30) AS days
    ), last AS (
      SELECT r.id, r.agent_id, r.created_at, r.input,
        row_number() OVER (PARTITION BY r.agent_id ORDER BY r.created_at DESC) AS n
      FROM runs r JOIN agents a ON a.id = r.agent_id AND a.runtime = r.provider
      WHERE r.status = 'completed' AND a.archived_at IS NULL
    )
    SELECT l.id, l.agent_id AS "agentId",
      coalesce(l.input->>'model', '') AS model,
      l.input->>'configHash' AS "configHash",
      jsonb_path_query_array(l.input, '$.mcpServers[*].name') AS "mcpServers",
      jsonb_path_query_array(l.input, '$.skills[*].slug') AS skills,
      CASE WHEN jsonb_typeof(l.input->'baselineContextTokens') = 'number'
        THEN (l.input->>'baselineContextTokens')::float8 END AS "baselineContextTokens",
      u."inputTokens", u."cacheReadTokens", u."outputTokens",
      -- Retention deletes by event age, so a run younger than the window still has all of them.
      l.created_at > now() - make_interval(days => retention.days) AS "eventsKept"
    FROM last l CROSS JOIN retention CROSS JOIN LATERAL (
      SELECT sum(coalesce(input_tokens,0) + coalesce(cache_write_tokens,0)
          + coalesce(cache_read_tokens,0))::float8 AS "inputTokens",
        sum(cache_read_tokens)::float8 AS "cacheReadTokens",
        sum(output_tokens)::float8 AS "outputTokens"
      FROM run_usage WHERE run_id = l.id
    ) u
    WHERE l.n <= ${window}
    ORDER BY l.created_at DESC`;
  const ids = runs.filter((r) => r.eventsKept).map((r) => r.id);
  // Claude and OpenRouter name MCP tools mcp__<server>__<tool>; Codex items carry the server.
  const tools = ids.length
    ? await sql<ToolRow[]>`
        SELECT run_id AS "runId", count(*)::int AS calls,
          array_remove(array_agg(DISTINCT coalesce(
            substring(data->>'name' FROM '^mcp__(.+?)__'),
            CASE WHEN data->>'type' = 'mcpToolCall' THEN data->>'server' END)), NULL) AS "mcpServers",
          array_remove(array_agg(DISTINCT CASE WHEN data->>'name' = 'Skill'
            THEN coalesce(data->'input'->>'skill', data->'input'->>'command') END), NULL) AS skills
        FROM events WHERE run_id IN ${sql(ids)} AND type = 'tool' AND data->>'phase' = 'started'
        GROUP BY run_id`
    : [];
  const byRun = new Map(tools.map((x) => [x.runId, x]));
  const history = new Map<string, DoctorRun[]>();
  for (const { id, agentId, eventsKept, ...run } of runs) {
    const used = byRun.get(id);
    const list = history.get(agentId) ?? [];
    list.push({
      ...run,
      tools: eventsKept
        ? {
            calls: used?.calls ?? 0,
            mcpServers: used?.mcpServers ?? [],
            skills: used?.skills ?? [],
          }
        : null,
    });
    history.set(agentId, list);
  }
  return history;
}
