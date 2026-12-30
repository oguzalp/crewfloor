'use client';
import { type ReactNode } from 'react';
import { ArrowUp, Square } from 'lucide-react';
import type { Runtime } from '@crewfloor/shared';
import { useAgentMentions } from '../agents/use-agent-mentions';
import { Button } from '../ui/button';
import { MarkdownEditor } from '../ui/markdown-editor';
import { ModelPicker } from './model-picker';
import { ThinkControl } from './think-control';
import type { Think } from './chat-model';

export type Choice = { model: string; think: Think };

/**
 * Message box with the agent chip, model and Think. While a run is active, Send (⌘↵) keeps the
 * message until the run ends (`queues`, #224). Stop cancels the active run.
 */
export function Composer({
  agent,
  runtime,
  agentModel,
  choice,
  onChoice,
  thinkUnsupported = false,
  connectionId = null,
  starters,
  autoFocus,
  onMention,
  mentionHint,
  mentionAlone,
  disabled,
  queues = false,
  text,
  onText,
  onSend,
  onStop,
}: {
  agent: ReactNode;
  runtime?: Runtime;
  agentModel: string;
  choice: Choice;
  onChoice: (choice: Choice) => void;
  thinkUnsupported?: boolean;
  /** The agent's connection, for its live model list. */
  connectionId?: string | null;
  /** Example prompts shown while the box is empty; one click puts it in the box. */
  starters?: string[];
  autoFocus?: boolean;
  /** An agent picked after a leading `@`; the typed name is already gone from the box. */
  onMention: (agentId: string) => void;
  mentionHint?: (agentId: string) => string;
  /** Picking leaves this box, so suggest only while it holds nothing else that would be lost. */
  mentionAlone?: boolean;
  disabled: boolean;
  /** The message waits for the reply under way instead of going out now. */
  queues?: boolean;
  text: string;
  onText: (text: string) => void;
  /** Resolves true when the message was accepted, so the box clears. */
  onSend: (prompt: string) => Promise<boolean>;
  onStop?: () => void;
}) {
  const mentions = useAgentMentions({
    text,
    onPick: (picked, rest) => {
      onText(rest);
      onMention(picked.id);
      return rest;
    },
    alone: mentionAlone,
    hint: mentionHint && ((a) => mentionHint(a.id)),
  });
  const canSend = !disabled && text.trim().length > 0;
  const send = async () => {
    if (canSend && (await onSend(text.trim()))) onText('');
  };
  return (
    <>
      {starters && !text && (
        <div
          role="group"
          aria-label="Example prompts"
          className="grid gap-2 min-[700px]:grid-cols-2"
        >
          {starters.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => onText(s)}
              className="rounded-card border border-line bg-panel p-3 text-left text-sm text-muted hover:border-accent hover:text-text"
            >
              {s}
            </button>
          ))}
        </div>
      )}
      <form
        aria-label="Composer"
        className="relative flex flex-col gap-2 rounded-card border border-line bg-panel p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        {mentions.list}
        <MarkdownEditor
          {...mentions.field}
          autoFocus={autoFocus}
          toolbar={false}
          grow
          aria-label="Message"
          rows={3}
          value={text}
          placeholder="Message the agent, or @ to pick another one…"
          className="composer-input text-sm"
          onChange={(e) => onText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void send();
            } else mentions.field.onKeyDown(e);
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          {agent}
          {runtime && (
            <>
              <ModelPicker
                runtime={runtime}
                agentModel={agentModel}
                value={choice.model}
                connectionId={connectionId}
                onChange={(model) => onChoice({ ...choice, model })}
              />
              <ThinkControl
                value={choice.think}
                unsupported={thinkUnsupported}
                onChange={(think) => onChoice({ ...choice, think })}
              />
            </>
          )}
          <span className="ml-auto flex gap-2">
            {onStop && (
              <Button type="button" variant="outline" size="sm" onClick={onStop}>
                <Square size={12} /> Stop
              </Button>
            )}
            <Button size="sm" disabled={!canSend} aria-keyshortcuts="Meta+Enter">
              <ArrowUp size={14} /> {queues ? 'Send after this reply' : 'Send'}
            </Button>
          </span>
        </div>
      </form>
    </>
  );
}
