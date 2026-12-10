'use client';
import { useParams } from 'next/navigation';
import { SessionDetail } from '../../../../components/sessions/session-detail';

// Session ids are `<provider>:<native id>`, so the segment arrives percent-encoded.
function decode(segment: string) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export default function Page() {
  const { id } = useParams<{ id: string }>();
  const sessionId = decode(id);
  return <SessionDetail key={sessionId} id={sessionId} />;
}
