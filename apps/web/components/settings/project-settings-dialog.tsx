'use client';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { SelectField } from '../ui/select-field';
import { useWorkspace } from '../shell/workspace';
import { ChecksWaitField } from './checks-wait-field';
import { CodeHostField } from './code-host-field';

type Row = Record<string, any>;

/** One project's merge rules, CEO plan rules and observation actions (#189). */
export function ProjectSettingsDialog({
  project: p,
  onClose,
  onHooks,
}: {
  project: Row | null;
  onClose: () => void;
  onHooks: (project: Row) => void;
}) {
  const { act, request } = useWorkspace();
  const save = (body: Row, message = 'Merge setting saved') =>
    act(() => request(`/projects/${p!.id}`, body, 'PATCH'), message);
  return (
    <Dialog
      open={!!p}
      onOpenChange={(v) => !v && onClose()}
      title={p ? p.name : 'Project'}
      description={p?.path}
    >
      {p && (
        <div className="dialog-form">
          <h3 className="text-sm font-semibold">Merging</h3>
          <label className="field">
            Merge policy
            <SelectField
              aria-label={`Merge policy for ${p.name}`}
              value={p.mergePolicy}
              onChange={(e) => void save({ mergePolicy: e.target.value })}
            >
              <option value="auto_after_review">Merge after a passing review</option>
              <option value="human">Ask me before merging</option>
            </SelectField>
          </label>
          <label className="field">
            Method
            <SelectField
              aria-label={`Merge method for ${p.name}`}
              value={p.mergeMethod}
              onChange={(e) => void save({ mergeMethod: e.target.value })}
            >
              <option value="squash">Squash</option>
              <option value="merge">Merge commit</option>
              <option value="rebase">Rebase</option>
            </SelectField>
          </label>
          <label className="field">
            Required checks (comma separated)
            <input
              key={(p.requiredChecks ?? []).join()}
              aria-label={`Required checks for ${p.name}`}
              placeholder="e.g. sf-validate, tests"
              defaultValue={(p.requiredChecks ?? []).join(', ')}
              onBlur={(e) => {
                const names = e.target.value
                  .split(',')
                  .map((x) => x.trim())
                  .filter(Boolean);
                if (names.join() !== (p.requiredChecks ?? []).join())
                  void save({ requiredChecks: names }, 'Required checks saved');
              }}
            />
            <span className="text-xs text-muted-foreground">
              The merge waits until each named check has run on the pull request and succeeded.
            </span>
          </label>
          <ChecksWaitField project={p} save={save} />
          <CodeHostField project={p} save={save} />
          <h3 className="text-sm font-semibold">Runs</h3>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-3.5 accent-accent"
              aria-label={`Separate worktree per run for ${p.name}`}
              checked={!p.runInPlace}
              onChange={(e) => void save({ runInPlace: !e.target.checked }, 'Run setting saved')}
            />
            Separate worktree per run
          </label>
          <span className="text-xs text-muted-foreground">
            On: each run of a Git project works on its own branch, which a pull request or you
            merge. Off: runs work in the project folder, one at a time. A folder without Git always
            works in place.
          </span>
          <label className="field">
            Setup command
            <input
              key={p.setupCommand ?? ''}
              aria-label={`Setup command for ${p.name}`}
              placeholder="e.g. pnpm install --frozen-lockfile && pnpm build"
              defaultValue={p.setupCommand ?? ''}
              onBlur={(e) => {
                const command = e.target.value.trim();
                if (command !== (p.setupCommand ?? ''))
                  void save({ setupCommand: command || null }, 'Setup command saved');
              }}
            />
            <span className="text-xs text-muted-foreground">
              Runs in each new worktree before the agent starts, on the host runner with your shell.
              A failure fails the run with its output.
            </span>
          </label>
          <h3 className="text-sm font-semibold">CEO plans</h3>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-3.5 accent-accent"
              aria-label={`Create CEO plans without asking for ${p.name}`}
              checked={p.autoConfirmPlans}
              onChange={(e) =>
                void save({ autoConfirmPlans: e.target.checked }, 'Plan setting saved')
              }
            />
            Create CEO plans without asking
          </label>
          <label className="field">
            Task limit per plan
            <input
              key={p.planTaskLimit}
              type="number"
              min={1}
              max={20}
              aria-label={`Plan task limit for ${p.name}`}
              defaultValue={p.planTaskLimit}
              onBlur={(e) => {
                const limit = e.target.valueAsNumber;
                if (limit === p.planTaskLimit) return;
                if (Number.isInteger(limit) && limit >= 1 && limit <= 20)
                  void save({ planTaskLimit: limit }, 'Plan setting saved');
                else e.target.value = String(p.planTaskLimit);
              }}
            />
          </label>
          <h3 className="text-sm font-semibold">Observation</h3>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() =>
                void act(
                  () => request(`/projects/${p.id}/observe`, {}),
                  'Codex history discovery queued',
                )
              }
            >
              Discover Codex history
            </Button>
            <Button variant="outline" onClick={() => onHooks(p)}>
              Connect Claude hooks
            </Button>
          </div>
          <h3 className="text-sm font-semibold">Remove</h3>
          <p className="subtle text-sm">
            Archive keeps its runs, chats and workflows as history, switches its workflows and
            schedules off and hides it from pickers. Delete is only for a project that was never
            used.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() => {
                if (!confirm(`Archive ${p.name}? You can restore it under Show archived.`)) return;
                void act(async () => {
                  await request(`/projects/${p.id}/archive`, {});
                  onClose();
                }, `${p.name} archived`);
              }}
            >
              Archive project
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                if (!confirm(`Delete ${p.name}? Only a project with no history can be deleted.`))
                  return;
                void act(async () => {
                  await request(`/projects/${p.id}`, undefined, 'DELETE');
                  onClose();
                }, `${p.name} deleted`);
              }}
            >
              Delete
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
