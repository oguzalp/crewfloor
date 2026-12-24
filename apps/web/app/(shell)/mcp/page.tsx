import { Suspense } from 'react';
import { McpScreen } from '../../../components/mcp/mcp-screen';

export default function Page() {
  // OauthStatus reads ?oauth=, which needs a Suspense boundary.
  return (
    <Suspense>
      <McpScreen />
    </Suspense>
  );
}
