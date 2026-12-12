import { z } from 'zod';

/**
 * Claude's AskUserQuestion tool (#42). The provider asks for permission to run it; Crewfloor shows
 * the questions on the approval card and returns the picked labels as `updatedInput.answers`,
 * keyed by question text (several labels are joined with ", ", free text is passed as is).
 */
export const questionToolName = 'AskUserQuestion';

const optionSchema = z.object({
  label: z.string().min(1).max(500),
  description: z.string().max(2000).optional(),
});
const questionSchema = z.object({
  question: z.string().min(1).max(2000),
  header: z.string().max(200).optional(),
  options: z.array(optionSchema).max(10).default([]),
  multiSelect: z.boolean().optional(),
});
const questionInputSchema = z.object({ questions: z.array(questionSchema).min(1).max(10) });
export type AgentQuestion = z.infer<typeof questionSchema>;

/** One answer per question text; free text is capped like a chat message. */
export const questionAnswersSchema = z
  .record(z.string().max(2000), z.string().trim().min(1).max(4000))
  .refine((answers) => Object.keys(answers).length > 0, 'Answer at least one question');
export type QuestionAnswers = z.infer<typeof questionAnswersSchema>;

/** The questions of an AskUserQuestion request, or null for any other request. */
export function agentQuestions(request: Record<string, unknown>): AgentQuestion[] | null {
  if (request.toolName !== questionToolName) return null;
  const parsed = questionInputSchema.safeParse(request.input);
  return parsed.success ? parsed.data.questions : null;
}

/** Keeps answers only for questions the request asked; refuses an answer to anything else. */
export function checkAnswers(request: Record<string, unknown>, answers: QuestionAnswers) {
  const questions = agentQuestions(request);
  if (!questions) throw new Error('Only a question from the agent takes answers');
  const asked = new Set(questions.map((q) => q.question));
  for (const key of Object.keys(answers))
    if (!asked.has(key)) throw new Error('An answer does not match any question');
  return answers;
}

/** The tool input Claude expects back: the original questions plus the answers. */
export function answeredInput(input: unknown, answers: QuestionAnswers): Record<string, unknown> {
  return { ...(input as Record<string, unknown>), answers };
}
