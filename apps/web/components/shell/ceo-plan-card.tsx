'use client';
import { useState } from 'react';
import { PLAN_REPLACED } from '@crewfloor/shared';
import { ProposedGoal } from './ceo-goal-plan';
import { ProposedPlan } from './ceo-proposed-plan';
import { Answers, BlockedStart, CeoQuestions } from './ceo-questions';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { assignee, existingLabel, startedTitles, templateLabel, type CeoPlan } from './lib/ceo';
import { TaskLink } from '../tasks/task-link';
import { useWorkspace } from './workspace';

type Props = {
  plan: CeoPlan;
  onChange: () => Promise<void>;
  /** In a chat the message is right above the card. */
  inChat?: boolean;
};
type Undone = { cancelled: number; started: string[] };

/** One CEO plan: a confirm card while proposed, else what happened to it, with Undo. */
export function CeoPlanCard({ plan, onChange, inChat }: Props) {
  const { act, request, loading } = useWorkspace();
  const [undone, setUndone] = useState<Undone | null>(null);
  const post = (action: string, body = {}, message?: string | ((r: any) => string)) =>
    act(async () => {
      const result = await request(`/ceo/plans/${plan.id}/${action}`, body);
      await onChange();
      return result;
    }, message);
  return (
    <article
      aria-label={plan.message || 'CEO plan'}
      className="flex flex-col gap-2 rounded-card border border-line bg-panel-2 p-3"
    >
      <p className="whitespace-pre-wrap break-words text-sm font-medium">
        {inChat || !plan.message ? 'Plan' : plan.message}
      </p>
      {plan.summary && <p className="text-xs text-muted">{plan.summary}</p>}
      {plan.status === 'blocked' ? (
        <BlockedStart plan={plan} disabled={loading} post={post} />
      ) : plan.status === 'proposed' && plan.questions.length ? (
        <CeoQuestions plan={plan} disabled={loading} post={post} />
      ) : plan.status === 'proposed' && plan.goal ? (
        <ProposedGoal plan={plan} goal={plan.goal} disabled={loading} post={post} />
      ) : plan.status === 'proposed' ? (
        <ProposedPlan plan={plan} disabled={loading} post={post} />
      ) : (
        <>
          <StatusLine plan={plan} />
          {plan.goal ? (
            <p className="text-xs">Goal {plan.goal.title} · follow it on Tasks, under Goals</p>
          ) : (
            <TaskTitles plan={plan} />
          )}
          {plan.questions.length > 0 && <Answers plan={plan} />}
          {undone && (
            <p role="status" className="text-xs text-muted">
              {plan.goal
                ? `Batch cancelled. ${undone.cancelled} not started, ${undone.started.length} already started and kept.`
                : `Cancelled ${undone.cancelled}.`}
              {!plan.goal &&
                undone.started.length > 0 &&
                ` Already started, kept: ${startedTitles(plan, undone.started).join(', ')}.`}
            </p>
          )}
          {plan.status === 'confirmed' && (
            <div className="flex justify-end">
              <Button
                variant="outline"
                size="sm"
                disabled={loading}
                onClick={() =>
                  void post('undo', {}, (r: Undone) => {
                    setUndone(r);
                    return 'Plan undone';
                  })
                }
              >
                Undo
              </Button>
            </div>
          )}
        </>
      )}
    </article>
  );
}

function StatusLine({ plan }: { plan: CeoPlan }) {
  if (plan.status === 'confirmed')
    return (
      <Badge variant="done" className="self-start">
        {plan.auto && plan.source === 'ceo'
          ? 'Created automatically'
          : plan.goal
            ? 'Goal run started'
            : 'Created'}
      </Badge>
    );
  const labels: Record<string, string> = { undone: 'Undone', answered: 'Answered' };
  return (
    <Badge variant="idle" className="self-start">
      {plan.reason === PLAN_REPLACED
        ? 'Replaced by a newer plan'
        : (labels[plan.status] ?? 'Dismissed')}
    </Badge>
  );
}

function TaskTitles({ plan }: { plan: CeoPlan }) {
  const { snapshot } = useWorkspace();
  return (
    <ul className="flex flex-col gap-1 text-xs">
      {plan.status !== 'dismissed' &&
        plan.hires.map((h) => (
          <li key={h.key}>
            {h.name} <span className="text-faint">· hired, {templateLabel(h)}</span>
          </li>
        ))}
      {plan.tasks.map((t, i) => {
        const skipped = plan.created?.[i]?.skipped;
        const taskId = plan.status === 'confirmed' ? plan.created?.[i]?.taskId : t.taskId;
        return (
          <li key={i}>
            {taskId ? <TaskLink task={{ id: taskId }}>{t.title}</TaskLink> : t.title}{' '}
            <span className="text-faint">· {assignee(t, snapshot.agents, plan.hires)}</span>
            {existingLabel(t) && <span className="text-faint"> · {existingLabel(t)}</span>}
            {skipped && <span className="text-muted"> · left as it was: {skipped}</span>}
          </li>
        );
      })}
    </ul>
  );
}
