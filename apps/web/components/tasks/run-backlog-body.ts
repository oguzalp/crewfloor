type Row = Record<string, any>;

/** The dialog's fields as the POST /batches body; the name says what the batch covers, so strips tell batches apart. */
export function batchBody(form: FormData, sources: Row[], projectId: string, goal?: Row) {
  // #222: the select is not a native one, so `required` does not stop an empty choice.
  if (form.get('agentId') === '') throw new Error('Choose an agent');
  const milestone = Number(form.get('milestone')) || undefined;
  const label = String(form.get('label') ?? '').trim() || undefined;
  const sourceId = String(form.get('sourceId') ?? '') || null;
  const source = sources.find((s) => s.id === sourceId);
  const maxTasks = Number(form.get('maxTasks')) || null;
  // #106: the hold labels for this batch; the field starts from the setting.
  const excludeLabels = String(form.get('holdLabels') ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  const name = [
    goal ? `Goal ${goal.title}` : (source?.name ?? 'All tasks'),
    milestone && `milestone ${milestone}`,
    label && `label ${label}`,
  ]
    .filter(Boolean)
    .join(' · ');
  return {
    name: name.slice(0, 100) || 'Backlog',
    sourceId,
    projectId,
    // #222: one agent takes the tasks one by one.
    ...(form.get('agentId')
      ? { agentId: form.get('agentId'), maxParallel: 1 }
      : { workflowId: form.get('workflowId'), maxParallel: Number(form.get('maxParallel')) }),
    rolling: form.get('rolling') === 'on',
    maxTasks,
    excludeLabels,
    filter: {
      ...(goal && { goalId: goal.id }),
      ...(milestone && { milestone }),
      ...(label && { labels: [label] }),
    },
  };
}
