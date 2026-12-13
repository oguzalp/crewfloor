'use client';
import { useState } from 'react';

/** A workflow step's prompt carries the whole issue; longer than this it starts folded. */
const LONG = 280;

/**
 * The run's prompt as the header title. A long prompt shows three lines and a toggle, so the
 * Result below it is on screen when the run opens.
 */
export function RunPrompt({ prompt }: { prompt: string }) {
  const long = prompt.length > LONG || prompt.split('\n').length > 3;
  const [open, setOpen] = useState(false);
  return (
    <>
      <h3 className={long && !open ? 'run-prompt-folded' : undefined}>{prompt}</h3>
      {long && (
        <button
          type="button"
          className="text-sm text-accent hover:underline"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? 'Show less' : 'Show full prompt'}
        </button>
      )}
    </>
  );
}
