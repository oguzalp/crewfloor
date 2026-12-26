'use client';
import { useState } from 'react';
import { Boxes, Plus, RefreshCw } from 'lucide-react';
import type { ModelPriceAction, MyModelsView } from '@crewfloor/shared';
import { Empty, PanelHeading } from '../shell/common';
import { relative } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { Skeleton } from '../ui/skeleton';
import { Switch } from '../ui/switch';
import { AddModelDialog } from './add-model';
import { MyModelRow } from './my-model-row';
import { PriceBookPanel } from './price-book-panel';
import { useMyModels } from './use-my-models';

function syncNote({ refreshing, fetchedAt, lastError }: MyModelsView['prices']) {
  if (refreshing) return 'Checking prices…';
  const last = fetchedAt
    ? `Prices last checked ${relative(fetchedAt).toLowerCase()}.`
    : 'Prices have not been checked yet.';
  return lastError ? `${last} The last try failed: ${lastError}. Current prices stay.` : last;
}

/** Settings → Models (#204): My models with their prices, then every price row. */
export function ModelsPanel() {
  const { act, request } = useWorkspace();
  const { view, error, load } = useMyModels();
  const [adding, setAdding] = useState(false);
  const [priceFor, setPriceFor] = useState<string | null>(null);
  const change = (work: () => Promise<unknown>, message: string) =>
    void act(async () => {
      await work();
      await load();
    }, message);
  const decide = (id: string, action: ModelPriceAction) =>
    change(
      () => request(`/models/${id}/price`, { action }),
      action === 'keep_old' ? 'Old price kept' : 'Price updated',
    );
  return (
    <>
      <section className="panel">
        <PanelHeading
          title="My models"
          count={view?.models.length}
          right={
            <button className="text-button teal" onClick={() => setAdding(true)}>
              <Plus size={14} /> Add model
            </button>
          }
        />
        {error && <p className="error-text px-3">{error}</p>}
        {!view && !error && <Skeleton label="Loading models" className="mx-3 mb-3 h-8" />}
        {view && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 pb-3 text-sm">
            <span className="flex items-center gap-2">
              <Switch
                aria-label="Update prices daily"
                checked={view.prices.auto}
                onChange={(auto) =>
                  change(
                    () => request('/models/prices', { auto }, 'PUT'),
                    auto ? 'Daily price updates on' : 'Daily price updates off',
                  )
                }
              />
              Update prices daily
            </span>
            <span className="text-muted">{syncNote(view.prices)}</span>
            <button
              className="text-button teal"
              disabled={view.prices.refreshing}
              onClick={() => change(() => request('/models/sync', {}), 'Checking prices')}
            >
              <RefreshCw
                size={14}
                className={view.prices.refreshing ? 'animate-spin' : undefined}
              />{' '}
              Sync now
            </button>
          </div>
        )}
        {view && !view.models.length && (
          <Empty
            icon={Boxes}
            title="No models yet"
            description="Models your agents use appear here, and you can add others."
          />
        )}
        {!!view?.models.length && (
          <div className="table-scroll">
            <table className="run-table">
              <thead>
                <tr>
                  <th>Model</th>
                  <th>Input / output</th>
                  <th>Price from</th>
                  <th>Used by</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {view.models.map((m) => (
                  <MyModelRow
                    key={m.id}
                    model={m}
                    onDecide={(action) => decide(m.id, action)}
                    onSetPrice={() => setPriceFor(m.modelId)}
                    onRemove={() =>
                      change(() => request(`/models/${m.id}`, undefined, 'DELETE'), 'Model removed')
                    }
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="panel-footer">
          USD per million tokens. Removing a model hides it from the model lists; past costs stay.
        </div>
      </section>
      <PriceBookPanel
        model={priceFor}
        setModel={setPriceFor}
        onAdded={() => void load()}
        version={view}
      />
      {adding && (
        <AddModelDialog
          mine={view?.models ?? []}
          onClose={() => setAdding(false)}
          onAdded={() => void load()}
        />
      )}
    </>
  );
}
