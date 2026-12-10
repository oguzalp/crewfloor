'use client';
import { Suspense } from 'react';
import { RunsScreen } from '../../../components/runs/runs-screen';

// The list pane stays mounted while /runs/<id> swaps the detail pane.
export default function RunsLayout({ children }: { children: React.ReactNode }) {
  // RunsScreen reads ?conversation=, which needs a Suspense boundary.
  return (
    <Suspense>
      <RunsScreen>{children}</RunsScreen>
    </Suspense>
  );
}
