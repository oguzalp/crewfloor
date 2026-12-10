import type { Metadata } from 'next';
import { WorkspaceProvider } from '../../../components/shell/workspace';
import { InviteForm } from '../../../components/shell/invite-form';

// The token is in the URL: never send it to another site as a Referer.
export const metadata: Metadata = { referrer: 'no-referrer' };

// Typed by hand: Next's global PageProps exists only after `next dev` or `next build` has generated .next/types.
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <WorkspaceProvider>
      <InviteForm token={token} />
    </WorkspaceProvider>
  );
}
