import { Sparkles } from 'lucide-react';
import { Empty } from './common';

const copy: Record<string, string> = {
  Office: 'The 3D office arrives in F1 · Management core + live office',
  Budget: 'Budget enforcement and the spend gauge arrive in F1',
};

export function ComingSoon({ section }: { section: string }) {
  return (
    <Empty icon={Sparkles} title={`${section} is on its way`} description={copy[section] || ''} />
  );
}
