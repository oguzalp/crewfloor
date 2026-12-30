'use client';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Loader2, Redo2, Undo2, Wand2 } from 'lucide-react';
import { Button } from '../ui/button';
import { useWorkspace } from '../shell/workspace';
import { findProject } from '../shell/lib/snapshot';
import { WorkflowCanvas, type CanvasStep } from './workflow-canvas';
import { CanvasPalette } from './canvas-palette';
import { projectAgents, stepAgents } from '../shell/lib/project-scope';
import { CanvasStepPanel } from './canvas-step-panel';
import { workflowEdges } from './workflow-edges';
import { renameStep, slotsOf, type DraftStep } from './workflow-graph';
import { checkDraft, toDraft } from './workflow-draft';
import type { WorkflowRow } from './workflow-form';
import { stepBadges, stepSubtitle } from './step-summary';
import { useCanvasEdits } from './use-canvas-edits';
import { useDraftHistory } from './use-draft-history';
import { useEditShortcuts } from './use-edit-shortcuts';

const NO_PATH = { nodes: new Set<string>(), edges: new Set<string>() };

/** #133: the diagram in edit mode: a draft with undo, saved through `PUT /workflows/:id`. */
export function WorkflowCanvasEditor(props: {
  workflow: WorkflowRow;
  onSaved: (w: WorkflowRow) => void;
  onExit: () => void;
}) {
  const { workflow } = props;
  const { request, snapshot } = useWorkspace();
  const initial = useMemo(() => toDraft(workflow), [workflow]);
  const history = useDraftHistory<DraftStep[]>(initial);
  const { draft, set } = history;
  const [selected, setSelected] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  // The name a step's routes use while its new name is empty or taken (mid-typing).
  const routeNames = useRef(new Map<string, string>());
  const agents = useMemo(
    () => projectAgents(snapshot.agents, workflow.projectId, stepAgents(workflow.steps)),
    [snapshot.agents, workflow],
  );
  const edits = useCanvasEdits(draft, set, agents, setSelected);
  const check = useMemo(() => checkDraft(workflow, draft), [workflow, draft]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  useEditShortcuts(history, dirty);

  const project = findProject(snapshot, workflow.projectId);
  const steps: CanvasStep[] = useMemo(
    () =>
      check.ordered.map((s) => ({
        id: s.key,
        name: s.name,
        kind: s.targetKind,
        subtitle: stepSubtitle(s, snapshot.agents, project) || 'choose who runs it',
        badges: stepBadges(s),
        current: false,
        visited: false,
        loops: 0,
        canvas: s.canvas,
        edit: {
          slots: slotsOf(s),
          warning:
            check.byStep.get(s.key) ??
            (check.unreachable.has(s.key) ? 'not reachable from Start' : undefined),
          onDelete: () => edits.remove(s.key),
        },
      })),
    [check, snapshot.agents, project, edits],
  );
  const edges = useMemo(
    () => workflowEdges(check.ordered.map((s) => ({ ...s, id: s.key }))),
    [check.ordered],
  );
  const open = useCallback((key: string) => setSelected((k) => (k === key ? null : key)), []);
  const rename = (key: string, name: string) => {
    const routeName = routeNames.current.get(key) ?? draft.find((s) => s.key === key)!.name;
    const free = name.trim() && !draft.some((s) => s.key !== key && s.name === name);
    if (free) routeNames.current.delete(key);
    else routeNames.current.set(key, routeName);
    set((d) => {
      const named = d.map((s) => (s.key === key ? { ...s, name: routeName } : s));
      return free
        ? renameStep(named, key, name)
        : d.map((s) => (s.key === key ? { ...s, name } : s));
    });
  };
  const save = async () => {
    if (!check.body) return;
    setSaving(true);
    setServerError(null);
    try {
      props.onSaved(await request(`/workflows/${workflow.id}`, check.body, 'PUT'));
    } catch (e: any) {
      setServerError(e.message);
    } finally {
      setSaving(false);
    }
  };
  const leave = () =>
    (!dirty || confirm('Discard your changes to this workflow?')) && props.onExit();
  const index = check.ordered.findIndex((s) => s.key === selected);
  const step = index >= 0 ? check.ordered[index]! : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <CanvasPalette onAdd={(kind) => edits.add(kind, selected)} />
        <span className="ml-auto flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Undo"
            disabled={!history.canUndo}
            onClick={history.undo}
          >
            <Undo2 size={15} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Redo"
            disabled={!history.canRedo}
            onClick={history.redo}
          >
            <Redo2 size={15} />
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!draft.some((s) => s.canvas)}
            onClick={() => set((d) => d.map((s) => ({ ...s, canvas: null })))}
          >
            <Wand2 size={14} /> Auto layout
          </Button>
          <Button variant="ghost" size="sm" onClick={leave}>
            {dirty ? 'Discard' : 'Done'}
          </Button>
          <Button size="sm" disabled={!dirty || !check.body || saving} onClick={() => void save()}>
            {saving ? <Loader2 size={14} className="spin" /> : 'Save'}
          </Button>
        </span>
      </div>
      {(serverError || check.general) && (
        <div className="alert error" role="alert">
          {serverError ?? check.general}
        </div>
      )}
      <div className="flow-layout flow-layout-edit">
        <section className="panel overflow-hidden">
          <WorkflowCanvas
            steps={steps}
            edges={edges}
            path={NO_PATH}
            loopLimit={workflow.loopLimit}
            selected={selected}
            onOpen={open}
            edit={edits.editing}
          />
        </section>
        {step && (
          <CanvasStepPanel
            key={step.key}
            step={step}
            index={index}
            steps={check.ordered}
            agents={agents}
            error={check.byStep.get(step.key)}
            onChange={(patch) =>
              set((d) => d.map((s) => (s.key === step.key ? { ...s, ...patch } : s)))
            }
            onRename={(name) => rename(step.key, name)}
            onRemove={() => edits.remove(step.key)}
            onClose={() => setSelected(null)}
          />
        )}
      </div>
    </div>
  );
}
