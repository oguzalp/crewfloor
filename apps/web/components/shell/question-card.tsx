'use client';
import { useState } from 'react';
import { MessageCircleQuestion } from 'lucide-react';
import { agentQuestions, type AgentQuestion } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { RunLine, useRunAgent, type Card } from './approval-card';
import { useWorkspace } from './workspace';

type Pick = { labels: string[]; other: string };
const empty: Pick = { labels: [], other: '' };

/** The answer Claude reads: the picked labels joined with ", ", plus any typed text. */
export function answerText(pick: Pick) {
  return [...pick.labels, pick.other.trim()].filter(Boolean).join(', ');
}

function QuestionFields({
  index,
  question: q,
  pick,
  onChange,
}: {
  index: number;
  question: AgentQuestion;
  pick: Pick;
  onChange: (pick: Pick) => void;
}) {
  const toggle = (label: string) =>
    onChange({
      ...pick,
      labels: q.multiSelect
        ? pick.labels.includes(label)
          ? pick.labels.filter((l) => l !== label)
          : [...pick.labels, label]
        : [label],
    });
  return (
    <fieldset className="flex flex-col gap-1 pt-2">
      <legend className="text-sm">
        {q.header && <span className="mr-2 text-xs text-muted">{q.header}</span>}
        {q.question}
      </legend>
      {q.options.map((o) => (
        <label key={o.label} className="flex items-start gap-2 text-sm">
          <input
            type={q.multiSelect ? 'checkbox' : 'radio'}
            name={`question-${index}`}
            className="mt-1"
            checked={pick.labels.includes(o.label)}
            onChange={() => toggle(o.label)}
          />
          <span>
            {o.label}
            {o.description && <small className="block text-xs text-muted">{o.description}</small>}
          </span>
        </label>
      ))}
      <input
        aria-label={`Other answer to: ${q.question}`}
        placeholder={q.options.length ? 'Or type your own answer' : 'Your answer'}
        className="rounded-control border border-line bg-bg-2 px-2 py-1 text-sm"
        value={pick.other}
        onChange={(e) =>
          onChange({ labels: q.multiSelect ? pick.labels : [], other: e.target.value })
        }
      />
    </fieldset>
  );
}

/** Claude's AskUserQuestion (#42): the agent gets the picked answers, not just "allow". */
export function QuestionCard({ approval: a, decide, disabled }: Card) {
  const { act, request } = useWorkspace();
  const { name } = useRunAgent(a.runId);
  const questions = agentQuestions(a.request) ?? [];
  const [picks, setPicks] = useState<Pick[]>(() => questions.map(() => empty));
  const answers = Object.fromEntries(
    questions.map((q, i) => [q.question, answerText(picks[i] ?? empty)]).filter(([, v]) => v),
  );
  const complete = Object.keys(answers).length === questions.length;
  const send = () => void act(() => request(`/approvals/${a.id}`, { decision: 'allow', answers }));

  return (
    <>
      <div className="flex items-center gap-2 text-sm font-medium">
        <MessageCircleQuestion size={16} />
        <span>{name} asks</span>
      </div>
      {questions.map((q, i) => (
        <QuestionFields
          key={q.question}
          index={i}
          question={q}
          pick={picks[i] ?? empty}
          onChange={(p) => setPicks(picks.map((old, j) => (j === i ? p : old)))}
        />
      ))}
      <RunLine runId={a.runId} />
      <div className="flex justify-end gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          data-shortcut="r"
          onClick={() => decide(a.id, 'deny')}
        >
          Dismiss
        </Button>
        <Button size="sm" disabled={disabled || !complete} onClick={send}>
          Send answers
        </Button>
      </div>
    </>
  );
}
