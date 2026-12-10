'use client';
import { Suspense } from 'react';
import { useParams } from 'next/navigation';
import { ChatScreen } from '../../../../components/chat/chat-screen';

export default function Page() {
  const { id } = useParams<{ id?: string[] }>();
  // ChatScreen reads ?agent=, which needs a Suspense boundary.
  return (
    <Suspense>
      <ChatScreen id={id?.[0]} />
    </Suspense>
  );
}
