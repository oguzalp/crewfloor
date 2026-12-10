'use client';
import { useRouter } from 'next/navigation';
import { ArrowRight } from 'lucide-react';
import { Button } from '../ui/button';
import { Field } from '../shell/common';
import { useWorkspace } from '../shell/workspace';

// Ported from the classic run modal; opens the queued continuation instead of closing a modal.
export function ContinueForm({ runId }: { runId: string }) {
  const { act, request, loading } = useWorkspace();
  const router = useRouter();
  return (
    <form
      className="continue-form"
      onSubmit={(e) => {
        e.preventDefault();
        const prompt = new FormData(e.currentTarget).get('prompt');
        void act(async () => {
          const next = await request(`/runs/${runId}/continue`, { prompt });
          if (next?.id) router.push(`/runs/${next.id}`);
        }, 'Continuation queued');
      }}
    >
      <Field label="Continue this session">
        <textarea name="prompt" required rows={3} placeholder="What should the agent do next?" />
      </Field>
      <Button size="sm" disabled={loading}>
        Continue in this worktree <ArrowRight size={14} />
      </Button>
    </form>
  );
}
