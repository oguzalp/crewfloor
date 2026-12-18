'use client';
import type { RequireTests, Transition } from '@crewfloor/shared';
import { EditorField } from '../agents/editor-field';

const splitNames = (v: string) =>
  v
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

/**
 * #10: the step goes on with success only when the tests its run reported (`report_tests`) pass.
 * A miss takes the failed route, or asks you when the step has none.
 */
export function TestsGateFields({
  transition: t,
  set,
}: {
  transition: Transition;
  set: (patch: Partial<Transition>) => void;
}) {
  const gate = t.require_tests;
  const update = (patch: Partial<RequireTests>) => {
    const next = Object.fromEntries(
      Object.entries({ ...gate, ...patch }).filter(([, v]) =>
        Array.isArray(v) ? v.length : v !== undefined && v !== false,
      ),
    ) as RequireTests;
    set({ require_tests: next });
  };
  return (
    <fieldset className="grid gap-2 text-sm">
      <label className="flex items-center gap-1.5">
        <input
          type="checkbox"
          className="size-3.5 accent-accent"
          checked={!!gate}
          onChange={(e) => set({ require_tests: e.target.checked ? {} : undefined })}
        />
        Require reported tests to pass before going on
      </label>
      {gate && (
        <div className="grid grid-cols-3 gap-3">
          <EditorField label="Minimum coverage (%)">
            <input
              type="number"
              min={0}
              max={100}
              value={gate.min_coverage ?? ''}
              placeholder="Any"
              onChange={(e) =>
                update({
                  min_coverage: e.target.value === '' ? undefined : Number(e.target.value),
                })
              }
            />
          </EditorField>
          <EditorField label="Suites that must be reported">
            <input
              defaultValue={(gate.suites ?? []).join(', ')}
              placeholder="Any, e.g. unit, e2e"
              onBlur={(e) => update({ suites: splitNames(e.target.value) })}
            />
          </EditorField>
          <label className="flex items-center gap-1.5 self-end pb-2">
            <input
              type="checkbox"
              className="size-3.5 accent-accent"
              checked={!!gate.allow_failed}
              onChange={(e) => update({ allow_failed: e.target.checked })}
            />
            Allow failing tests
          </label>
        </div>
      )}
    </fieldset>
  );
}
