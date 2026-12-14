import { describe, expect, it, vi } from 'vitest';
import { toolDecision } from '../apps/runner/src/claude-permission';
import { withPermissions } from '../apps/runner/src/permissions';
import {
  agentQuestions,
  answeredInput,
  checkAnswers,
  defaultPermissions,
  questionAnswersSchema,
  UNATTENDED_ANSWER,
  UNATTENDED_DENIAL,
  type AdapterContext,
} from '../packages/shared/src/index';

const input = {
  questions: [
    {
      question: 'Force main back to 2ead63d?',
      header: 'Main',
      options: [{ label: 'Yes' }, { label: 'No', description: 'Leave main as it is' }],
      multiSelect: false,
    },
    {
      question: 'Which checks?',
      options: [{ label: 'Lint' }, { label: 'Tests' }],
      multiSelect: true,
    },
  ],
};
const request = { toolName: 'AskUserQuestion', input, toolUseId: 'tool-q' };

function context(over: Partial<AdapterContext> = {}): AdapterContext {
  return {
    signal: new AbortController().signal,
    emit: vi.fn(async () => {}),
    approve: vi.fn(async () => true),
    ...over,
  };
}

describe('AskUserQuestion requests (#42)', () => {
  it('reads the questions only from an AskUserQuestion request', () => {
    expect(agentQuestions(request)?.map((q) => q.question)).toEqual([
      'Force main back to 2ead63d?',
      'Which checks?',
    ]);
    expect(agentQuestions({ toolName: 'Bash', input: { command: 'ls' } })).toBeNull();
    expect(agentQuestions({ toolName: 'AskUserQuestion', input: {} })).toBeNull();
  });
  it('accepts answers only for questions that were asked', () => {
    expect(checkAnswers(request, { 'Which checks?': 'Lint, Tests' })).toEqual({
      'Which checks?': 'Lint, Tests',
    });
    expect(() => checkAnswers(request, { 'Something else?': 'Yes' })).toThrow('does not match');
    expect(() => checkAnswers({ toolName: 'Bash' }, { x: 'y' })).toThrow('Only a question');
    expect(questionAnswersSchema.safeParse({}).success).toBe(false);
    expect(questionAnswersSchema.safeParse({ q: '  ' }).success).toBe(false);
  });
  it('returns the questions with the answers as the tool input', () => {
    expect(answeredInput(input, { 'Which checks?': 'Tests' })).toEqual({
      ...input,
      answers: { 'Which checks?': 'Tests' },
    });
  });
});

describe('toolDecision', () => {
  it('sends the answers back to Claude', async () => {
    const answer = vi.fn(async () => ({ 'Force main back to 2ead63d?': 'No' }));
    const ctx = context({ answer });
    expect(await toolDecision(ctx, request)).toEqual({
      behavior: 'allow',
      updatedInput: { ...input, answers: { 'Force main back to 2ead63d?': 'No' } },
      toolUseID: 'tool-q',
    });
    expect(ctx.approve).not.toHaveBeenCalled();
  });
  it('denies a dismissed question', async () => {
    const ctx = context({ answer: async () => null });
    expect(await toolDecision(ctx, request)).toMatchObject({
      behavior: 'deny',
      message: 'The user dismissed the question in Crewfloor',
    });
  });
  it('refuses a question at once in an unattended workflow run, and nothing else', async () => {
    const answer = vi.fn(async () => ({ 'Which checks?': 'Lint' }));
    const approve = vi.fn(async () => true);
    const ctx = withPermissions(defaultPermissions, context({ answer, approve, unattended: true }));
    expect(await toolDecision(ctx, request)).toEqual({
      behavior: 'deny',
      message: UNATTENDED_ANSWER,
      toolUseID: 'tool-q',
    });
    expect(answer).not.toHaveBeenCalled();
    expect(approve).not.toHaveBeenCalled();
    const read = { toolName: 'Read', input: { file_path: 'a.ts' }, toolUseId: 'tool-r' };
    expect(await toolDecision(ctx, read)).toMatchObject({ behavior: 'allow' });
  });

  it('refuses an ask permission in an unattended run instead of waiting in the inbox', async () => {
    const approve = vi.fn(async () => true);
    const emit = vi.fn(async () => {});
    const ask = { ...defaultPermissions, bash: 'ask' as const };
    const bash = { toolName: 'Bash', input: { command: 'ls' }, toolUseId: 'tool-b' };
    const unattended = withPermissions(ask, context({ approve, emit, unattended: true }));
    expect(await toolDecision(unattended, bash)).toMatchObject({ behavior: 'deny' });
    expect(approve).not.toHaveBeenCalled();
    expect(emit).toHaveBeenCalledWith('error', { message: UNATTENDED_DENIAL, toolName: 'Bash' });
    // The same agent in a normal run still asks.
    expect(await toolDecision(withPermissions(ask, context({ approve })), bash)).toMatchObject({
      behavior: 'allow',
    });
    expect(approve).toHaveBeenCalledOnce();
  });

  it('keeps plain approvals for other tools and for contexts without answers', async () => {
    const answer = vi.fn(async () => null);
    const bash = { toolName: 'Bash', input: { command: 'ls' }, toolUseId: 't' };
    expect(await toolDecision(context({ answer }), bash)).toMatchObject({ behavior: 'allow' });
    expect(answer).not.toHaveBeenCalled();
    expect(await toolDecision(context(), request)).toMatchObject({
      behavior: 'allow',
      updatedInput: input,
    });
  });
  it('passes questions through the agent permissions to the user', async () => {
    const answer = vi.fn(async () => ({ 'Which checks?': 'Lint' }));
    const ctx = withPermissions(defaultPermissions, context({ answer }));
    expect(await ctx.answer!(request)).toEqual({ 'Which checks?': 'Lint' });
    const aborted = new AbortController();
    aborted.abort();
    const gone = withPermissions(defaultPermissions, context({ answer, signal: aborted.signal }));
    expect(await gone.answer!(request)).toBeNull();
    expect(answer).toHaveBeenCalledOnce();
  });
});
