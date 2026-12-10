import type { RunUsageSummary } from '@crewfloor/shared';
import { usageLines } from './run-usage';

const columns = ['Model', 'Input', 'Output', 'Cache read', 'Cache write 5m', 'Cache write 1h'];

/** Recorded (price-book) usage per model; the provider estimate shows only when it differs. */
export function RunUsageTable({ usage }: { usage?: RunUsageSummary }) {
  const lines = usageLines(usage);
  if (!lines) return <p className="subtle">No usage reported.</p>;
  return (
    <div className="table-scroll">
      <table className="run-table">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c}>{c}</th>
            ))}
            <th>Recorded cost</th>
          </tr>
        </thead>
        <tbody>
          {/* One row per source and model, so a model can repeat (Codex subagent threads). */}
          {lines.map((l, row) => (
            <tr key={row} data-testid="usage-row">
              <td className="nowrap">{l.model}</td>
              {[l.input, l.output, l.cacheRead, l.cacheWrite5m, l.cacheWrite1h].map((v, i) => (
                <td key={i} className="font-mono">
                  {v}
                </td>
              ))}
              <td className="font-mono nowrap">
                {l.cost}
                {l.estimate && <span className="subtle"> (provider {l.estimate})</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
