'use client';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type SyntheticEvent } from 'react';
import { departmentColor } from '../shell/lib/format';
import { projectAgents } from '../shell/lib/project-scope';
import { useWorkspace } from '../shell/workspace';
import { cn } from '../ui/utils';
import { mentionQuery, suggestAgents } from './mention';
import { Avatar } from './org-chart';

type Row = Record<string, any>;
type TextField = HTMLInputElement | HTMLTextAreaElement;

/**
 * Agent suggestions for a text field: typing `@Li` at its start lists the matching agents. Arrows
 * move, Enter, Tab or a click picks, Escape closes. Spread `field` on the input and render `list`
 * in the same positioned box; it opens above the field.
 */
export function useAgentMentions({
  text,
  onPick,
  hint,
  alone = false,
}: {
  text: string;
  /** Puts the pick in the field and returns its new text; `rest` is the text after the typed name. */
  onPick: (agent: Row, rest: string) => string;
  /** What picking this agent does, at the end of its row. */
  hint?: (agent: Row) => string;
  /** Suggest only while the field holds nothing but the name. */
  alone?: boolean;
}) {
  const { snapshot, selectedProject } = useWorkspace();
  const id = useId();
  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  const [closedAt, setClosedAt] = useState<string | null>(null);
  const [active, setActive] = useState({ query: '', index: 0 });
  const list = useRef<HTMLUListElement>(null);

  const agents = projectAgents(snapshot.agents, selectedProject) as (Row & { name: string })[];
  const query =
    focused && closedAt !== text && !(alone && text.slice(caret).trim())
      ? mentionQuery(text, caret, agents)
      : null;
  const found = query === null ? [] : suggestAgents(query, agents);
  const open = found.length > 0;
  // A new query starts at the best match again.
  const index = active.query === query ? Math.min(active.index, found.length - 1) : 0;
  useEffect(() => {
    if (open) list.current?.children[index]?.scrollIntoView({ block: 'nearest' });
  }, [open, index]);

  const pick = (agent: Row) => {
    setClosedAt(onPick(agent, text.slice(caret).trimStart()));
  };
  const onKeyDown = (e: KeyboardEvent<TextField>) => {
    if (!open || e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey)
      return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step)
      setActive({ query: query ?? '', index: (index + step + found.length) % found.length });
    else if (e.key === 'Enter' || e.key === 'Tab') pick(found[index]);
    else if (e.key === 'Escape') setClosedAt(text);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const trackCaret = (e: SyntheticEvent<TextField>) => {
    setCaret(e.currentTarget.selectionStart ?? 0);
  };

  return {
    field: {
      'aria-autocomplete': 'list' as const,
      'aria-controls': open ? `${id}-list` : undefined,
      'aria-activedescendant': open ? `${id}-${index}` : undefined,
      autoComplete: 'off',
      onKeyDown,
      onSelect: trackCaret,
      onInput: trackCaret,
      onFocus: () => setFocused(true),
      onBlur: () => setFocused(false),
    },
    list: open && (
      <ul
        ref={list}
        id={`${id}-list`}
        role="listbox"
        aria-label="Agents"
        className="absolute bottom-full left-0 z-20 mb-2 max-h-64 w-80 max-w-full overflow-y-auto rounded-card border border-line bg-panel p-1.5 shadow-md"
      >
        {found.map((agent, i) => {
          const department = snapshot.departments.find((d) => d.id === agent.departmentId)?.name;
          return (
            <li
              key={agent.id}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === index}
              className={cn(
                'flex cursor-pointer items-center gap-2 rounded-control px-2 py-1.5 hover:bg-panel-2',
                i === index && 'bg-panel-2',
              )}
              onMouseDown={(e) => e.preventDefault()} // keeps focus in the field
              onClick={() => pick(agent)}
            >
              <Avatar name={agent.name} color={departmentColor(department ?? 'shared')} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{agent.name}</span>
                {agent.role && (
                  <span className="block truncate text-xs text-muted">{agent.role}</span>
                )}
              </span>
              {hint && <span className="shrink-0 text-xs text-muted">{hint(agent)}</span>}
            </li>
          );
        })}
      </ul>
    ),
  };
}
