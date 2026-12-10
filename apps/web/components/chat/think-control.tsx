import { cn } from '../ui/utils';
import { thinkLevels, type Think } from './chat-model';

const names: Record<Think, string> = { '': 'Default', low: 'Low', medium: 'Medium', high: 'High' };

/** Segmented Think control; Default uses the agent's own level. */
export function ThinkControl({
  value,
  onChange,
  unsupported,
}: {
  value: Think;
  onChange: (value: Think) => void;
  /** The model reported it takes no thinking level on the last turn. */
  unsupported: boolean;
}) {
  return (
    <div className="flex items-center gap-2">
      <div
        role="radiogroup"
        aria-label="Think"
        className="flex h-8 items-center rounded-pill border border-line bg-panel-2 p-0.5"
        title={unsupported ? 'This model does not take a thinking level.' : undefined}
      >
        {thinkLevels.map((level) => (
          <button
            key={level}
            type="button"
            role="radio"
            aria-checked={value === level}
            disabled={unsupported}
            onClick={() => onChange(level)}
            className={cn(
              'h-full rounded-pill px-3 text-xs text-muted disabled:opacity-50',
              value === level && 'bg-panel text-text shadow-sm',
            )}
          >
            {names[level]}
          </button>
        ))}
      </div>
      {unsupported && (
        <small className="text-xs text-faint">This model does not take a thinking level.</small>
      )}
    </div>
  );
}
