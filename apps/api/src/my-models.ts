import { and, eq, isNull, sql as dsql } from 'drizzle-orm';
import { z } from 'zod';
import {
  catalogModelSchema,
  modelProvider,
  myModelInputSchema,
  PRICE_LIST_KEY,
  type AvailableModel,
  type ModelProvider,
  type UsageEntry,
} from '@crewfloor/shared';
import { db, type Tx } from './db.js';
import { NotFoundError } from './agents.js';
import * as s from './schema.js';

/** The workspace's models (#204): what agents use, what a person picked and what runs reported. */
type Run = typeof s.runs.$inferSelect;
export const storedModels = z.array(catalogModelSchema).catch([]);

// The same mapping as `modelProvider()`; migration 0095 fills the table with it.
const usedModels = dsql`
  SELECT a.id::text AS agent_id, a.name AS agent_name, m.model, CASE
      WHEN a.runtime = 'openrouter' OR (a.runtime = 'claude' AND c.kind = 'openrouter_key') THEN 'openrouter'
      WHEN a.runtime = 'claude' THEN 'anthropic'
      WHEN a.runtime = 'codex' THEN 'openai'
    END AS provider
  FROM agents a LEFT JOIN connections c ON c.id = a.connection_id
  CROSS JOIN LATERAL (SELECT a.model UNION SELECT s.model FROM agent_subagents s WHERE s.agent_id = a.id) m(model)
  WHERE a.archived_at IS NULL AND m.model <> '' AND m.model <> 'inherit'`;

/**
 * Lists every model an agent or subagent uses now, however the agent was made (editor, template,
 * team file, CEO). Called before each read, so no write path has to remember it.
 */
export const adoptAgentModels = () =>
  db.execute(dsql`
    INSERT INTO workspace_models (provider, model_id, added_by)
    SELECT DISTINCT u.provider, u.model, 'agent' FROM (${usedModels}) u WHERE u.provider IS NOT NULL
    ON CONFLICT (provider, model_id) DO UPDATE SET removed_at = NULL
      WHERE workspace_models.removed_at IS NOT NULL`);

export const listedModels = () =>
  db
    .select()
    .from(s.workspaceModels)
    .where(isNull(s.workspaceModels.removedAt))
    .orderBy(s.workspaceModels.provider, s.workspaceModels.modelId);

export async function agentsByModel() {
  const rows = await db.execute<{
    agent_id: string;
    agent_name: string;
    provider: string;
    model: string;
  }>(dsql`SELECT * FROM (${usedModels}) u ORDER BY agent_name`);
  const map = new Map<string, { id: string; name: string }[]>();
  for (const r of rows) {
    const key = `${r.provider}/${r.model}`;
    map.set(key, [...(map.get(key) ?? []), { id: r.agent_id, name: r.agent_name }]);
  }
  return map;
}

/** Every model in the cached provider lists, once per provider and id. */
export async function catalogedModels(): Promise<AvailableModel[]> {
  const rows = await db
    .select({ catalog: s.modelCatalogs, kind: s.connections.kind })
    .from(s.modelCatalogs)
    .leftJoin(s.connections, eq(s.connections.id, s.modelCatalogs.connectionId));
  const found = new Map<string, AvailableModel>();
  for (const { catalog, kind } of rows) {
    const provider = catalog.key === PRICE_LIST_KEY ? null : modelProvider(catalog.runtime, kind);
    if (!provider) continue;
    for (const m of storedModels.parse(catalog.models)) {
      const key = `${provider}/${m.id}`;
      if (!found.has(key)) found.set(key, { ...m, isDefault: false, provider });
    }
  }
  return [...found.values()];
}

/** Adds a model a person picked; a removed one comes back. */
export async function addMyModel(raw: unknown) {
  const input = myModelInputSchema.parse(raw);
  const [row] = await db
    .insert(s.workspaceModels)
    .values({ ...input, addedBy: 'person' })
    .onConflictDoUpdate({
      target: [s.workspaceModels.provider, s.workspaceModels.modelId],
      set: { removedAt: null, name: dsql`coalesce(excluded.name, ${s.workspaceModels.name})` },
    })
    .returning();
  return row;
}

export async function myModel(id: string) {
  const [row] = await db
    .select()
    .from(s.workspaceModels)
    .where(and(eq(s.workspaceModels.id, id), isNull(s.workspaceModels.removedAt)));
  if (!row) throw new NotFoundError('Model not found');
  return row;
}

/** Hides a model from the pickers; its prices and past costs stay. */
export async function removeMyModel(id: string) {
  const row = await myModel(id);
  const agents = (await agentsByModel()).get(`${row.provider}/${row.modelId}`);
  if (agents)
    throw new Error(`Used by ${agents.map((a) => a.name).join(', ')}: choose another model first`);
  await db
    .update(s.workspaceModels)
    .set({ removedAt: new Date() })
    .where(eq(s.workspaceModels.id, id));
}

/**
 * Lists a model a run reported, since a subagent may use one nobody chose. Returns its provider, or
 * null when the id is not a known provider's. On OpenRouter the id is the one it was billed under.
 */
export async function addRunModel(
  tx: Tx,
  run: Pick<Run, 'provider' | 'input'>,
  entry: Pick<UsageEntry, 'model' | 'priceKey'>,
): Promise<ModelProvider | null> {
  const kind = (run.input as { connection?: { kind?: string } | null }).connection?.kind ?? null;
  const provider = modelProvider(run.provider, kind);
  const modelId = provider === 'openrouter' ? entry.model : entry.priceKey;
  if (!provider || !modelId || modelId.length > 200) return null;
  await tx
    .insert(s.workspaceModels)
    .values({ provider, modelId, addedBy: 'run' })
    .onConflictDoNothing();
  return provider;
}
