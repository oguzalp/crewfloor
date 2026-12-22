'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '../ui/button';
import type { Post } from './ceo-proposed-plan';
import type { CeoPlan } from './lib/ceo';

type Props = { plan: CeoPlan; disabled: boolean; post: Post };

/** What the CEO asks before it plans a new project (#158). An empty answer leaves it to the CEO. */
export function CeoQuestions({ plan, disabled, post }: Props) {
  const [answers, setAnswers] = useState(plan.questions.map(() => ''));
  const set = (i: number, value: string) =>
    setAnswers(answers.map((a, n) => (n === i ? value : a)));
  return (
    <>
      <p className="text-xs text-muted">
        The CEO asks before it plans. Leave an answer empty to let it decide.
      </p>
      <ol className="flex flex-col gap-3">
        {plan.questions.map((q, i) => (
          <li key={i} className="flex flex-col gap-1">
            <p className="text-sm">{q.question}</p>
            {q.options.length > 0 && (
              <div role="group" aria-label={q.question} className="flex flex-wrap gap-1">
                {q.options.map((option) => (
                  <Button
                    key={option}
                    size="sm"
                    variant="outline"
                    className="h-auto text-left whitespace-normal aria-pressed:border-accent"
                    aria-pressed={answers[i] === option}
                    onClick={() => set(i, answers[i] === option ? '' : option)}
                  >
                    {option}
                  </Button>
                ))}
              </div>
            )}
            <input
              aria-label={`Answer ${i + 1}`}
              maxLength={2000}
              placeholder={q.options.length ? 'Or your own answer' : 'Your answer'}
              className="rounded-control border border-line bg-bg-2 px-2 py-1 text-sm"
              value={answers[i]}
              onChange={(e) => set(i, e.target.value)}
            />
          </li>
        ))}
      </ol>
      <div className="flex items-center justify-end gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => void post('dismiss')}
        >
          Dismiss
        </Button>
        <Button
          size="sm"
          disabled={disabled}
          onClick={() => void post('answer', { answers }, 'Answers sent; the CEO is planning')}
        >
          Send answers
        </Button>
      </div>
    </>
  );
}

export function Answers({ plan }: { plan: CeoPlan }) {
  return (
    <dl className="flex flex-col gap-1 text-xs">
      {plan.questions.map((q, i) => (
        <div key={i}>
          <dt className="text-muted">{q.question}</dt>
          {q.answer !== undefined && <dd>{q.answer || 'The CEO decides'}</dd>}
        </div>
      ))}
    </dl>
  );
}

/** The CEO could not plan a new project: why, where to fix it, and another try. */
export function BlockedStart({ plan, disabled, post }: Props) {
  return (
    <>
      <p role="status" className="text-xs">
        The CEO could not plan this project: {plan.reason}.
      </p>
      <p className="text-xs text-muted">
        The project and its goal are ready. Check the CEO on{' '}
        <Link href="/agents" className="underline">
          Agents
        </Link>{' '}
        and its key in{' '}
        <Link href="/settings/connections" className="underline">
          Connections
        </Link>
        , then try again.
      </p>
      <div className="flex items-center justify-end gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => void post('dismiss')}
        >
          Dismiss
        </Button>
        <Button size="sm" disabled={disabled} onClick={() => void post('retry')}>
          Try again
        </Button>
      </div>
    </>
  );
}
