import { MousePointerClick } from 'lucide-react';
import { Empty } from '../../../components/shell/common';

export default function Page() {
  return (
    <Empty
      icon={MousePointerClick}
      title="Select a run"
      description="Open a run to see its conversation, timeline, usage and changes."
    />
  );
}
