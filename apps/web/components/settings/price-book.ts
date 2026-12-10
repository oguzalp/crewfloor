export type PriceRow = {
  id: string;
  modelId: string;
  validFrom: string;
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
  cacheWriteUsdPerMTok: number;
  cacheWrite1hUsdPerMTok: number;
  cacheReadUsdPerMTok: number;
  source: string;
};

/** Rows arrive newest first per model, so the first one already started is in force. */
export function currentPriceIds(rows: PriceRow[], now = Date.now()) {
  const current = new Map<string, string>();
  for (const r of rows)
    if (!current.has(r.modelId) && new Date(r.validFrom).getTime() <= now)
      current.set(r.modelId, r.id);
  return new Set(current.values());
}
