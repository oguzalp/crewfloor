'use client';
import { useState } from 'react';

/** A workflow step's prompt carries the whole issue; longer than this it starts folded. */
const LONG = 280;

/** What the agent was asked, as the person's message; a long one shows three lines and a toggle. */
export function RunPrompt({ prompt }: { prompt: string }) {
  const long = prompt.length > LONG || prompt.split('\n').length > 3;
  const [open, setOpen] = useState(false);
  return (
    <div className="chat-prompt">
      <p className={long && !open ? 'run-prompt-folded' : undefined}>{prompt}</p>
      {long && (
        <button
          type="button"
          className="text-sm text-accent hover:underline"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? 'Show less' : 'Show full task'}
        </button>
      )}
    </div>
  );
}
