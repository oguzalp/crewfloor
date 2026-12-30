'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { matchMention, type Runtime } from '@crewfloor/shared';
import { projectAgents } from '../shell/lib/project-scope';
import { useWorkspace } from '../shell/workspace';
import { Composer, type Choice } from './composer';
import { SelectField } from '../ui/select-field';
import { ProjectSelect, useProjectChoice } from '../shell/project-field';
import { findProject } from '../shell/lib/snapshot';

type Agent = Record<string, any> & { id: string; name: string };

const starters = [
  'Summarise what changed in this project this week.',
  'Find the slowest test and suggest a fix.',
  'Review the open TODOs and pick the three most useful.',
  'Draft a plan for the next issue in the backlog.',
];

/**
 * Pick an agent, then the first message starts the conversation in the top bar's project; only
 * "All projects" asks for one here. A message that starts with `@Name` goes to that agent,
 * whoever is picked.
 */
export function NewChat({ agentId, onCreated }: { agentId?: string; onCreated: () => void }) {
  const { snapshot, act, request } = useWorkspace();
  const router = useRouter();
  const [picked, setPicked] = useState(agentId ?? '');
  const [text, setText] = useState('');
  const [choice, setChoice] = useState<Choice>({ model: '', think: '' });
  const project = useProjectChoice();
  const agents = projectAgents(snapshot.agents, project.id) as Agent[];
  const agent = agents.find((a) => a.id === picked) ?? agents[0];
  const projectName = project.known && findProject(snapshot, project.id)?.name;

  const pick = (id: string) => {
    setPicked(id);
    if (id !== agent?.id) setChoice({ model: '', think: '' });
  };

  const send = async (message: string) => {
    const mention = matchMention(message, agents);
    const target = mention?.agent ?? agent;
    const prompt = mention?.rest ?? message;
    // The model and Think were chosen for the picked agent.
    const chosen: Choice = target.id === agent.id ? choice : { model: '', think: '' };
    let sent = false;
    await act(async () => {
      const { conversation } = await request('/conversations', {
        agentId: target.id,
        projectId: project.id,
        prompt,
        ...(chosen.model && { model: chosen.model }),
        ...(chosen.think && { effort: chosen.think }),
      });
      sent = true;
      onCreated();
      router.push(`/chat/${conversation.id}`);
    });
    return sent;
  };

  return (
    <section
      aria-label="New chat"
      className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-4 p-6"
    >
      <div className="text-center">
        <h2 className="text-title font-semibold">What should we work on?</h2>
        <p className="mt-2 text-sm text-muted">
          {agent
            ? `Your first message starts a conversation with ${agent.name}${projectName ? ` in ${projectName}` : ''}. ${project.id ? 'Pick another agent below.' : 'Choose a project below, or in the top bar for every page.'}`
            : 'Pick an agent below.'}
        </p>
      </div>
      {agent?.runtime === 'openrouter' && (
        <p className="text-sm text-muted">
          OpenRouter agents have no files or shell and no worktree; they work with their granted MCP
          tools only.
        </p>
      )}
      {!agents.length && <p className="text-sm text-muted">Create an agent first on Agents.</p>}
      <Composer
        text={text}
        onText={setText}
        onMention={pick}
        autoFocus={!!agentId}
        agent={
          <>
            <SelectField
              aria-label="Agent"
              className="select-chip"
              value={agent?.id ?? ''}
              onChange={(e) => pick(e.target.value)}
            >
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </SelectField>
            {!project.known && <ProjectSelect choice={project} className="select-chip" />}
          </>
        }
        runtime={agent?.runtime as Runtime | undefined}
        connectionId={agent?.connectionId ?? null}
        agentModel={agent?.model ?? ''}
        choice={choice}
        onChoice={setChoice}
        disabled={!agent || !project.id}
        starters={agents.length ? starters : undefined}
        onSend={send}
      />
    </section>
  );
}
