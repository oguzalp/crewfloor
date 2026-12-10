'use client';
import { ShellFrame } from '../../components/shell/shell-frame';
import { WorkspaceProvider } from '../../components/shell/workspace';

export default function ShellLayout({ children }: { children: React.ReactNode }) {
  return (
    <WorkspaceProvider>
      <ShellFrame>{children}</ShellFrame>
    </WorkspaceProvider>
  );
}
