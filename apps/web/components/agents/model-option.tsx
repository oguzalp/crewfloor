import type { CatalogModel } from '@crewfloor/shared';
import { modelMeta } from './model-options';

/** One model in a search list: name, id, then context and price. */
export function ModelOption({ model, provider }: { model: CatalogModel; provider?: string }) {
  const meta = [provider, modelMeta(model)].filter(Boolean).join(' · ');
  return (
    <span className="model-option">
      <span className="model-option-name">{model.name ?? model.id}</span>
      {model.name && <code>{model.id}</code>}
      {meta && <small>{meta}</small>}
    </span>
  );
}
