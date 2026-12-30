'use client';
import { Bold, Code, Heading2, Italic, Link, List, ListChecks } from 'lucide-react';
import { useRef, useState } from 'react';
import { GrowingTextarea } from './growing-textarea';
import { Markdown } from './markdown';
import { cn } from './utils';

type TextareaProps = React.ComponentProps<'textarea'> & {
  frontmatter?: boolean;
  /** false keeps only Write / Preview: no formatting buttons, no ⌘B/⌘I/⌘K. */
  toolbar?: boolean;
  /** Makes a controlled field as tall as its text instead of a fixed number of rows. */
  grow?: boolean;
};

/** Replaces the selection so React's onChange fires and the browser keeps undo. */
function insert(el: HTMLTextAreaElement, text: string, select?: [number, number]) {
  el.focus();
  if (!document.execCommand?.('insertText', false, text)) {
    const { selectionStart: s, selectionEnd: e } = el;
    const next = el.value.slice(0, s) + text + el.value.slice(e);
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(el, next);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
  if (select) el.setSelectionRange(...select);
}

function wrap(el: HTMLTextAreaElement, before: string, after: string, fallback: string) {
  const { selectionStart: s, selectionEnd: e, value } = el;
  const inner = value.slice(s, e) || fallback;
  insert(el, before + inner + after, [s + before.length, s + before.length + inner.length]);
}

function prefixLines(el: HTMLTextAreaElement, prefix: string) {
  const { selectionStart: s, selectionEnd: e, value } = el;
  const start = value.lastIndexOf('\n', s - 1) + 1;
  el.setSelectionRange(start, e);
  const lines = value.slice(start, e).split('\n');
  insert(el, lines.map((l) => prefix + l).join('\n'));
}

const TOOLS = [
  {
    label: 'Bold (⌘B)',
    icon: Bold,
    run: (el: HTMLTextAreaElement) => wrap(el, '**', '**', 'bold'),
  },
  {
    label: 'Italic (⌘I)',
    icon: Italic,
    run: (el: HTMLTextAreaElement) => wrap(el, '_', '_', 'italic'),
  },
  { label: 'Heading', icon: Heading2, run: (el: HTMLTextAreaElement) => prefixLines(el, '## ') },
  { label: 'Bulleted list', icon: List, run: (el: HTMLTextAreaElement) => prefixLines(el, '- ') },
  {
    label: 'Task list',
    icon: ListChecks,
    run: (el: HTMLTextAreaElement) => prefixLines(el, '- [ ] '),
  },
  { label: 'Code', icon: Code, run: (el: HTMLTextAreaElement) => wrap(el, '`', '`', 'code') },
  {
    label: 'Link (⌘K)',
    icon: Link,
    run: (el: HTMLTextAreaElement) => wrap(el, '[', '](https://)', 'text'),
  },
];
const KEYS: Record<string, number> = { b: 0, i: 1, k: 6 };

/**
 * The textarea comes first in the DOM so a wrapping <label> labels it, not the
 * first toolbar button; CSS moves the bar above it.
 *
 * A Markdown field (#189): the plain textarea (so forms, labels and tests keep
 * working) with a Write / Preview switch and a small formatting toolbar.
 * Accepts every textarea prop, controlled or uncontrolled.
 */
export function MarkdownEditor({
  className,
  frontmatter,
  toolbar = true,
  grow = false,
  onChange,
  onKeyDown,
  ...props
}: TextareaProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [mode, setMode] = useState<'write' | 'preview'>('write');
  const [own, setOwn] = useState(String(props.defaultValue ?? ''));
  const text = props.value !== undefined ? String(props.value) : own;
  const tab = (m: typeof mode, label: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={mode === m}
      className={cn('md-tab', mode === m && 'md-tab-active')}
      onClick={() => setMode(m)}
    >
      {label}
    </button>
  );
  const Textarea = grow ? GrowingTextarea : 'textarea';
  return (
    <div className={cn('md-editor', className)}>
      <Textarea
        {...props}
        ref={ref}
        hidden={mode === 'preview'}
        onChange={(e) => {
          setOwn(e.target.value);
          onChange?.(e);
        }}
        onKeyDown={(e) => {
          const i = KEYS[e.key.toLowerCase()];
          if (toolbar && (e.metaKey || e.ctrlKey) && i !== undefined) {
            e.preventDefault();
            TOOLS[i].run(e.currentTarget);
          }
          onKeyDown?.(e);
        }}
      />
      <div className="md-bar">
        <div role="tablist" aria-label="Editor mode" className="flex gap-1">
          {tab('write', 'Write')}
          {tab('preview', 'Preview')}
        </div>
        {toolbar && mode === 'write' && (
          <div className="flex gap-0.5" role="toolbar" aria-label="Formatting">
            {TOOLS.map((t) => (
              <button
                key={t.label}
                type="button"
                className="md-tool"
                aria-label={t.label}
                title={t.label}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => ref.current && t.run(ref.current)}
              >
                <t.icon size={15} />
              </button>
            ))}
          </div>
        )}
      </div>
      {mode === 'preview' &&
        (text.trim() ? (
          <Markdown text={text} frontmatter={frontmatter} className="md-preview" />
        ) : (
          <p className="md-preview text-faint">Nothing to preview yet.</p>
        ))}
    </div>
  );
}
