export type RunTestSuite = {
  id: string;
  suite: string;
  passed: number;
  failed: number;
  skipped: number;
  coverage: number | null;
  failures: { name: string; message?: string }[];
  command: string | null;
};

/** #10: one line per suite, for screen readers and the summary row. */
export function suiteSummary(t: RunTestSuite) {
  const parts = [`${t.passed} passed`, `${t.failed} failed`];
  if (t.skipped) parts.push(`${t.skipped} skipped`);
  if (t.coverage !== null) parts.push(`${t.coverage}% coverage`);
  return parts.join(' · ');
}

/** #10: what the agent reported with `report_tests`; hidden when it reported nothing. */
export function RunTests({ tests }: { tests?: RunTestSuite[] }) {
  if (!tests?.length) return null;
  return (
    <section className="run-reply run-tests" aria-label="Tests">
      <h4 className="text-sm font-semibold">Tests</h4>
      <p className="subtle text-xs">Reported by the agent.</p>
      <ul className="text-sm">
        {tests.map((t) => (
          <li key={t.id}>
            <details>
              <summary className={t.failed ? 'run-tests-failed' : 'run-tests-passed'}>
                <strong>{t.suite}</strong> {suiteSummary(t)}
              </summary>
              {t.command && <code className="subtle text-xs">{t.command}</code>}
              {t.failures.length > 0 && (
                <ul className="run-tests-failures">
                  {t.failures.map((f, i) => (
                    <li key={i}>
                      <span>{f.name}</span>
                      {f.message && <pre className="text-xs">{f.message}</pre>}
                    </li>
                  ))}
                </ul>
              )}
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}
