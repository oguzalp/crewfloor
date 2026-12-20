'use client';
import { Plus, Trash2 } from 'lucide-react';
import { MAX_BRANCHES, MIN_BRANCHES, type WorkflowBranch } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { EditorField } from '../agents/editor-field';
import { MarkdownEditor } from '../ui/markdown-editor';
import { SelectField } from '../ui/select-field';

type Row = Record<string, any>;

/**
 * #139: the branches of a parallel step. They start together, read-only in the step's worktree,
 * and the step goes on once every one has ended.
 */
export function BranchesEditor(props: {
  branches: WorkflowBranch[];
  agents: Row[];
  roles: string[];
  onChange: (branches: WorkflowBranch[]) => void;
}) {
  const { branches, onChange } = props;
  const set = (i: number, patch: Partial<WorkflowBranch>) =>
    onChange(branches.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  const add = () =>
    onChange([
      ...branches,
      {
        name: `Branch ${String.fromCharCode(65 + branches.length)}`,
        targetKind: 'role',
        target: '',
        promptTemplate: 'Check {{task.title}}:\n\n{{handoff}}',
      },
    ]);
  return (
    <div className="flex flex-col gap-2" data-testid="workflow-branches">
      <p className="text-sm text-muted">
        Branches run at the same time and may read but not edit files. The step goes on when all of
        them have ended: any blocked branch makes it blocked, then any failed one failed.
      </p>
      {branches.map((b, i) => (
        <fieldset
          key={i}
          aria-label={`Branch ${i + 1}`}
          className="flex flex-col gap-2 rounded-md border border-dashed border-line p-2"
        >
          <div className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2">
            <EditorField label={`Branch ${i + 1} name`}>
              <input value={b.name} onChange={(e) => set(i, { name: e.target.value })} />
            </EditorField>
            <EditorField label="Runs on">
              <SelectField
                value={b.targetKind}
                onChange={(e) =>
                  set(i, { targetKind: e.target.value as WorkflowBranch['targetKind'], target: '' })
                }
              >
                <option value="role">Any agent with a role</option>
                <option value="agent">A fixed agent</option>
              </SelectField>
            </EditorField>
            {b.targetKind === 'agent' ? (
              <EditorField label="Agent">
                <SelectField value={b.target} onChange={(e) => set(i, { target: e.target.value })}>
                  <option value="">Choose…</option>
                  {props.agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </SelectField>
              </EditorField>
            ) : (
              <EditorField label="Role">
                <input
                  list="workflow-branch-roles"
                  value={b.target}
                  onChange={(e) => set(i, { target: e.target.value })}
                />
              </EditorField>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Remove branch ${i + 1}`}
              disabled={branches.length <= MIN_BRANCHES}
              onClick={() => onChange(branches.filter((_, j) => j !== i))}
            >
              <Trash2 size={14} />
            </Button>
          </div>
          <EditorField label={`Branch ${i + 1} prompt`} hint="Same placeholders as a step prompt">
            <MarkdownEditor
              rows={4}
              value={b.promptTemplate}
              onChange={(e) => set(i, { promptTemplate: e.target.value })}
            />
          </EditorField>
        </fieldset>
      ))}
      <datalist id="workflow-branch-roles">
        {props.roles.map((r) => (
          <option key={r} value={r} />
        ))}
      </datalist>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="self-start"
        disabled={branches.length >= MAX_BRANCHES}
        onClick={add}
      >
        <Plus size={14} /> Add branch
      </Button>
    </div>
  );
}
