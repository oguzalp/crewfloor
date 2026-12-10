const SURFACES = ['bg', 'bg-2', 'panel', 'panel-2'] as const;
const LINES = ['line', 'line-2'] as const;
const TEXT_LEVELS = ['text', 'muted', 'faint'] as const;
const STATUSES = [
  'status-working',
  'status-tool',
  'status-waiting',
  'status-stopped',
  'status-done',
  'status-idle',
  'status-paused',
  'status-subagent',
] as const;
const DEPARTMENTS = [
  'dept-ceo',
  'dept-engineering',
  'dept-qa',
  'dept-code-review',
  'dept-marketing',
  'dept-sales',
  'dept-support',
  'dept-shared',
] as const;
const SPACING = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16] as const;
const TYPE_SCALE = [
  ['2xs', '--text-2xs'],
  ['xs', '--text-xs'],
  ['sm', '--text-sm'],
  ['label', '--text-label'],
  ['base', '--text-base'],
  ['md', '--text-md'],
  ['lg', '--text-lg'],
  ['xl', '--text-xl'],
  ['title', '--text-title'],
  ['2xl', '--text-2xl'],
  ['3xl', '--text-3xl'],
  ['display', '--text-display'],
] as const;

function Swatch({ name, cssVar }: { name: string; cssVar: string }) {
  return (
    <div className="design-swatch">
      <span className="design-swatch-color" style={{ background: `var(${cssVar})` }} />
      <code>{name}</code>
    </div>
  );
}

export function TokensPanel() {
  return (
    <div className="design-section-grid">
      <section>
        <h3>Surfaces</h3>
        <div className="design-swatch-row">
          {SURFACES.map((n) => (
            <Swatch key={n} name={`--${n}`} cssVar={`--${n}`} />
          ))}
        </div>
      </section>
      <section>
        <h3>Lines</h3>
        <div className="design-swatch-row">
          {LINES.map((n) => (
            <Swatch key={n} name={`--${n}`} cssVar={`--${n}`} />
          ))}
        </div>
      </section>
      <section>
        <h3>Text levels</h3>
        <div className="design-swatch-row">
          {TEXT_LEVELS.map((n) => (
            <Swatch key={n} name={`--${n}`} cssVar={`--${n}`} />
          ))}
        </div>
      </section>
      <section>
        <h3>Accent</h3>
        <div className="design-swatch-row">
          <Swatch name="--accent" cssVar="--accent" />
          <Swatch name="--accent-ink" cssVar="--accent-ink" />
        </div>
      </section>
      <section>
        <h3>Status</h3>
        <div className="design-swatch-row">
          {STATUSES.map((n) => (
            <Swatch key={n} name={`--${n}`} cssVar={`--${n}`} />
          ))}
        </div>
      </section>
      <section>
        <h3>Department palette</h3>
        <div className="design-swatch-row">
          {DEPARTMENTS.map((n) => (
            <Swatch key={n} name={`--${n}`} cssVar={`--${n}`} />
          ))}
        </div>
      </section>
      <section>
        <h3>Radii</h3>
        <div className="design-swatch-row">
          {(
            [
              'radius-xs',
              'radius-sm',
              'radius-control',
              'radius-card',
              'radius-lg',
              'radius-xl',
              'radius-pill',
            ] as const
          ).map((n) => (
            <div key={n} className="design-radius-sample" style={{ borderRadius: `var(--${n})` }}>
              <code>--{n}</code>
            </div>
          ))}
        </div>
      </section>
      <section>
        <h3>Shadow</h3>
        <div className="design-shadow-sample" style={{ boxShadow: 'var(--shadow-md)' }}>
          <code>--shadow-md</code>
        </div>
      </section>
      <section>
        <h3>Spacing (4px grid)</h3>
        <div className="flex flex-col gap-1">
          {SPACING.map((n) => (
            <div key={n} className="flex items-center gap-3">
              <code className="w-20 shrink-0">--space-{n}</code>
              <span
                className="h-3 rounded-sm bg-accent"
                style={{ width: `var(--space-${n})` }}
                aria-hidden
              />
            </div>
          ))}
        </div>
      </section>
      <section>
        <h3>Type scale</h3>
        <div className="design-type-scale">
          {TYPE_SCALE.map(([label, cssVar]) => (
            <p key={cssVar} style={{ fontSize: `var(${cssVar})` }}>
              <code>{cssVar}</code> {label} — Agents working in sync.
            </p>
          ))}
        </div>
      </section>
    </div>
  );
}
