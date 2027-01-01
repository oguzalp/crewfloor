import { formatDateTime } from '../../lib/format-date';
import type { ModelPriceAction, MyModel } from '@crewfloor/shared';
import { relative } from '../shell/lib/format';
import { Button } from '../ui/button';
import { priceSource, priceText, providerNames } from './my-models';

/** One model in Settings → Models, with a second row while a changed price waits for an answer. */
export function MyModelRow({
  model: m,
  onDecide,
  onSetPrice,
  onRemove,
}: {
  model: MyModel;
  onDecide: (action: ModelPriceAction) => void;
  onSetPrice: () => void;
  onRemove: () => void;
}) {
  const label = m.name ?? m.modelId;
  // OpenRouter reports what it charged for each run, so its models need no price.
  const charged = m.provider === 'openrouter';
  return (
    <>
      <tr data-testid="my-model">
        <td>
          <div className="flex flex-col gap-0.5">
            <span>
              {label}{' '}
              {m.addedBy === 'run' && (
                <span className="badge whitespace-nowrap" style={{ textTransform: 'none' }}>
                  Added by a run
                </span>
              )}
            </span>
            <small className="text-muted">
              {providerNames[m.provider]}
              {m.name && (
                <>
                  {' · '}
                  <code className="inline-block whitespace-nowrap">{m.modelId}</code>
                </>
              )}
            </small>
          </div>
        </td>
        <td className="nowrap font-mono">{m.price ? priceText(m.price) : '—'}</td>
        <td>
          <div className="flex flex-col gap-0.5">
            <span className="min-w-32">{priceSource(m)}</span>
            {m.priceCheckedAt && (
              <small
                className="whitespace-nowrap text-muted"
                title={formatDateTime(m.priceCheckedAt)}
              >
                Checked {relative(m.priceCheckedAt).toLowerCase()}
              </small>
            )}
          </div>
        </td>
        <td>{m.agents.map((a) => a.name).join(', ') || '—'}</td>
        <td>
          <div className="flex flex-wrap justify-end gap-x-3 gap-y-1">
            {m.price?.origin === 'person' && !charged && (
              <button className="text-button" onClick={() => onDecide('automatic')}>
                Use automatic price
              </button>
            )}
            {!m.alias && !charged && (
              <button
                className="text-button"
                aria-label={`Set price for ${label}`}
                onClick={onSetPrice}
              >
                Set price
              </button>
            )}
            <button
              className="text-button"
              aria-label={`Remove ${label}`}
              disabled={!!m.agents.length}
              title={m.agents.length ? 'An agent uses this model' : undefined}
              onClick={onRemove}
            >
              Remove
            </button>
          </div>
        </td>
      </tr>
      {m.held && !m.held.kept && m.price && (
        <tr data-testid="held-price">
          <td colSpan={5}>
            <div className="flex flex-wrap items-center gap-3">
              <span className="price-held">
                New price for {label}: {priceText(m.held.rates)}, now {priceText(m.price)}. It
                changed a lot, so it is not used until you decide.
              </span>
              <Button size="sm" onClick={() => onDecide('use_new')}>
                Use new price
              </Button>
              <Button size="sm" variant="outline" onClick={() => onDecide('keep_old')}>
                Keep old price
              </Button>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
