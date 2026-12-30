'use client';
import { useRef, useState } from 'react';
import { Mic, Send } from 'lucide-react';
import { useAgentMentions } from '../agents/use-agent-mentions';
import { Button } from '../ui/button';
import { GrowingTextarea } from '../ui/growing-textarea';
import { useDictation } from '../voice/use-dictation';
import { assignee, type CeoPlan } from './lib/ceo';
import { useOpenPanelTab } from './side-panel';
import { useWorkspace } from './workspace';

type Sent = { plan?: CeoPlan; runId?: string };

/**
 * Send talks to the CEO (#51): a leading `@Name` becomes a task for that agent at once (the API
 * matches the name); any other message starts a CEO run, and the CEO tab waits for its plan.
 */
export function CommandBar() {
  const { act, request, snapshot, selectedProject, setCeoPendingRun } = useWorkspace();
  const openPanelTab = useOpenPanelTab();
  const [prompt, setPrompt] = useState('');
  const [hint, setHint] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const dictation = useDictation(input, setPrompt);
  const mentions = useAgentMentions({
    text: prompt,
    onPick: (agent, rest) => {
      const next = `@${agent.name} ${rest}`;
      setPrompt(next);
      return next;
    },
  });
  const status = dictation.listening
    ? 'Listening…'
    : hint ||
      dictation.error ||
      (dictation.supported ? '' : 'Voice input needs Chrome, Edge or Safari.');
  const send = () =>
    act(
      async () => {
        const body = {
          message: prompt,
          ...(selectedProject ? { projectId: selectedProject } : {}),
        };
        const sent: Sent = await request('/ceo/messages', body);
        setPrompt('');
        if (sent.runId) {
          setCeoPendingRun(sent.runId);
          openPanelTab('ceo');
        }
        return sent;
      },
      (sent: Sent) =>
        sent.plan ? `Task created for ${assignee(sent.plan.tasks[0], snapshot.agents)}` : '',
    );
  return (
    <form
      className="relative flex items-end gap-2 border-t border-line bg-panel p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!prompt.trim()) return setHint('Write a task first');
        setHint('');
        void send();
      }}
    >
      {mentions.list}
      <GrowingTextarea
        className="command-input min-w-0 flex-1 text-sm"
        {...mentions.field}
        ref={input}
        rows={1}
        aria-label="Task for the agent"
        title="Enter sends, Shift+Enter starts a new line"
        placeholder="Give a task to the CEO, or @Name for one agent…"
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        onKeyDown={(e) => {
          mentions.field.onKeyDown(e);
          // An Enter that picked an agent or confirms an IME word sends nothing.
          if (e.key !== 'Enter' || e.shiftKey || e.altKey) return;
          if (e.defaultPrevented || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (!e.repeat) e.currentTarget.form?.requestSubmit();
        }}
      />
      {status && (
        <span role="status" className="self-center text-sm text-muted">
          {status}
        </span>
      )}
      {/* Hold to talk; releasing only fills the input, so nothing is sent until Send or Enter. */}
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label="Hold to talk (Alt+V)"
        title="Hold to talk (Alt+V)"
        aria-pressed={dictation.listening}
        disabled={!dictation.supported}
        onPointerDown={(e) => {
          e.preventDefault(); // keeps focus in the input, so Enter sends the edited text
          dictation.start();
        }}
        onPointerUp={dictation.stop}
        onPointerLeave={dictation.stop}
        onPointerCancel={dictation.stop}
      >
        <Mic size={14} />
      </Button>
      <Button>
        <Send size={14} /> Send
      </Button>
    </form>
  );
}
