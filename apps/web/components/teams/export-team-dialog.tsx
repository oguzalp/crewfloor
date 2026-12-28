'use client';
import type { WorkflowRow } from '../workflows/workflow-form';
import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { TeamFinding } from '@crewfloor/shared';
import { Field } from '../shell/common';
import { useWorkspace } from '../shell/workspace';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { Tick, toggled } from './team-text';

type Exported = {
  content: string;
  agents: string[];
  added: string[];
  skills: string[];
  workflows: string[];
  notes: string[];
  findings: TeamFinding[];
};
const fileName = (name: string) =>
  `${
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'team'
  }.crewfloor-team.json`;

function download(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: fileName(name) });
  link.click();
  URL.revokeObjectURL(url);
}

/** What goes in and what may be private in it; the download waits for a tick when needed. */
function ExportSummary({ made }: { made: Exported }) {
  const lists = [
    ['Agents', made.agents],
    ['Added because a workflow names them', made.added],
    ['Skills', made.skills],
    ['Workflows', made.workflows],
  ] as const;
  return (
    <div className="flex flex-col gap-3 text-sm">
      {lists.map(
        ([label, list]) =>
          list.length > 0 && (
            <div key={label}>
              <strong>{label}:</strong> {list.join(', ')}
            </div>
          ),
      )}
      <p className="m-0 text-muted">
        Not in the file: keys, connections, sign-ins, MCP server settings, budgets and project
        folders.
      </p>
      {made.notes.length > 0 && (
        <ul className="m-0 pl-5">
          {[...new Set(made.notes)].map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
      {made.findings.length > 0 && (
        <div className="alert" role="alert">
          <div>
            <strong>Check these places before you share the file</strong>
            <ul className="m-0 max-h-40 overflow-auto pl-5">
              {made.findings.map((x, i) => (
                <li key={i}>
                  {x.where}, line {x.line}:{' '}
                  {x.kind === 'key' ? 'looks like a key or password' : 'a folder on a computer'}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

/** #190: choose agents and workflows, see what goes in, download one file. */
export function ExportTeamDialog({ onClose }: { onClose: () => void }) {
  const { snapshot, request, act, error, loading } = useWorkspace();
  const agents = snapshot.agents.filter((a) => !a.archivedAt && a.role !== 'ceo');
  const [workflows, setWorkflows] = useState<{ id: string; name: string }[]>([]);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [agentIds, setAgentIds] = useState<string[]>([]);
  const [workflowIds, setWorkflowIds] = useState<string[]>([]);
  const [made, setMade] = useState<Exported | null>(null);
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    void act(async () => {
      const rows = await request('/workflows');
      setWorkflows(rows.filter((w: WorkflowRow) => !w.archivedAt && !w.singleAgentId));
    });
  }, [act, request]);

  const submit = () => {
    if (made) {
      download(name, made.content);
      return onClose();
    }
    void act(async () => {
      setMade(await request('/teams/export', { name, description, agentIds, workflowIds }));
      setChecked(false);
    });
  };
  const choices = [
    ['Agents', agents, agentIds, setAgentIds],
    ['Workflows', workflows, workflowIds, setWorkflowIds],
  ] as const;

  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title="Export a team"
      description="One file with agents, their skills and workflows, to share or to move."
    >
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      <form
        className="dialog-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {made ? (
          <>
            <ExportSummary made={made} />
            {made.findings.length > 0 && (
              <Tick checked={checked} onChange={setChecked}>
                I checked these places; the file is safe to share
              </Tick>
            )}
          </>
        ) : (
          <>
            <Field label="Team name">
              <input
                required
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field label="Description (optional)">
              <input
                maxLength={500}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </Field>
            {choices.map(
              ([label, rows, ids, set]) =>
                rows.length > 0 && (
                  <fieldset key={label} className="skill-choices flex flex-col gap-1">
                    <legend>{label}</legend>
                    {rows.map((row) => (
                      <Tick
                        key={row.id}
                        checked={ids.includes(row.id)}
                        onChange={(on) => set(toggled(ids, row.id, on))}
                      >
                        {row.name}
                      </Tick>
                    ))}
                  </fieldset>
                ),
            )}
          </>
        )}
        <div className="dialog-actions">
          <Button type="button" variant="ghost" onClick={() => (made ? setMade(null) : onClose())}>
            {made ? 'Back' : 'Cancel'}
          </Button>
          <Button
            disabled={
              loading ||
              (made
                ? made.findings.length > 0 && !checked
                : !agentIds.length && !workflowIds.length)
            }
          >
            {loading ? <Loader2 size={15} className="spin" /> : made ? 'Download file' : 'Preview'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
