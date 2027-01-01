'use client';
import { formatDateTime } from '../../lib/format-date';
import { useCallback, useEffect, useState } from 'react';
import { Plus, Receipt } from 'lucide-react';
import { Skeleton } from '../ui/skeleton';
import { Empty, Field, PanelHeading } from '../shell/common';
import { FormDialog } from '../shell/form-dialog';
import { usd } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { currentPriceIds, type PriceRow } from './price-book';

const rates = [
  ['inputUsdPerMTok', 'Input'],
  ['outputUsdPerMTok', 'Output'],
  ['cacheWriteUsdPerMTok', 'Cache write 5m'],
  ['cacheWrite1hUsdPerMTok', 'Cache write 1h'],
  ['cacheReadUsdPerMTok', 'Cache read'],
] as const;

/** The append-only price book (USD per million tokens); rows are never edited or deleted. */
export function PriceBookPanel({
  model,
  setModel,
  onAdded,
  version,
}: {
  /** The model a price is being entered for; '' = any model, null = the form is closed. */
  model: string | null;
  setModel: (model: string | null) => void;
  onAdded: () => void;
  /** Changes when prices may have changed. */
  version: unknown;
}) {
  const { request } = useWorkspace();
  const [rows, setRows] = useState<PriceRow[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(
    () =>
      request('/price-book').then(
        (data: PriceRow[]) => {
          setRows(data);
          setError('');
        },
        (e: Error) => setError(e.message),
      ),
    [request],
  );
  useEffect(() => void load(), [load, version]);
  const current = currentPriceIds(rows ?? []);
  const models = [...new Set(rows?.map((r) => r.modelId))];
  const submit = async (form: FormData) => {
    const at = String(form.get('validFrom') ?? '');
    await request('/price-book', {
      model: form.get('model'),
      // Empty means now; a datetime-local value is the browser's local time.
      validFrom: (at ? new Date(at) : new Date()).toISOString(),
      ...Object.fromEntries(rates.map(([key]) => [key, Number(form.get(key))])),
      source: form.get('source'),
    });
    await load();
    onAdded();
  };
  return (
    <section className="panel">
      <PanelHeading
        title="Price history"
        count={rows?.length}
        right={
          <button className="text-button teal" onClick={() => setModel('')}>
            <Plus size={14} /> Add price
          </button>
        }
      />
      {error && <p className="error-text px-3">{error}</p>}
      {!rows && !error && <Skeleton label="Loading prices" className="mx-3 mb-3 h-8" />}
      {rows && !rows.length && (
        <Empty icon={Receipt} title="No prices" description="Runs show as unpriced." />
      )}
      {!!rows?.length && (
        <div className="table-scroll">
          <table className="run-table">
            <thead>
              <tr>
                <th>Model</th>
                <th>Valid from</th>
                {rates.map(([key, label]) => (
                  <th key={key}>{label}</th>
                ))}
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} data-testid="price-row">
                  <td className="nowrap">
                    {r.modelId} {current.has(r.id) && <span className="badge ready">current</span>}
                  </td>
                  <td className="nowrap">{formatDateTime(r.validFrom)}</td>
                  {rates.map(([key]) => (
                    <td key={key} className="font-mono">
                      {usd(r[key])}
                    </td>
                  ))}
                  <td>
                    {/^https?:\/\//.test(r.source) ? (
                      <a href={r.source} target="_blank" rel="noreferrer">
                        link
                      </a>
                    ) : (
                      r.source
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="panel-footer">
        USD per million tokens. A new price applies to runs created from its start; past runs keep
        theirs. A price you add is not replaced by automatic updates.
      </div>
      <FormDialog
        open={model !== null}
        onClose={() => setModel(null)}
        title="Add price"
        message="Price added"
        onSubmit={submit}
      >
        <Field label="Model id">
          <input
            name="model"
            required
            maxLength={200}
            list="price-models"
            defaultValue={model ?? ''}
          />
          <datalist id="price-models">
            {models.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </Field>
        {rates.map(([key, label]) => (
          <Field key={key} label={`${label} (USD / 1M tokens)`}>
            <input name={key} type="number" required min="0" max="1000000" step="any" />
          </Field>
        ))}
        <Field label="Valid from" hint="Leave empty to start now. Past times are rejected.">
          <input name="validFrom" type="datetime-local" />
        </Field>
        <Field label="Source URL (optional)">
          <input name="source" type="url" placeholder="https://…" />
        </Field>
      </FormDialog>
    </section>
  );
}
