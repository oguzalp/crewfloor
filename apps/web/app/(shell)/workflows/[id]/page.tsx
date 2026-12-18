'use client';
import { useParams } from 'next/navigation';
import { WorkflowDiagramScreen } from '../../../../components/workflows/workflow-diagram-screen';

export default function Page() {
  const { id } = useParams<{ id: string }>();
  return <WorkflowDiagramScreen id={id} />;
}
