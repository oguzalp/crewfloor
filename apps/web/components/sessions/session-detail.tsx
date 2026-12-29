'use client';
import { useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Loader2, ScrollText } from 'lucide-react';
import { captureLevelSchema } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Empty, ProviderIcon, StatusBadge } from '../shell/common';
import { useWorkspace } from '../shell/workspace';
import { SessionHeader } from './session-header';
import { SessionTimeline } from './session-timeline';
import { buildTimeline, sessionFresh, sessionHref, sessionStatus } from './session-timeline-model';
import { TranscriptLoad, canLoadTranscript, lastTranscriptLoad } from './transcript-load';
import { useSessionEvents } from './use-session-events';

type Row = Record<string, any>;

const statusOnlyText =
  'Only status is captured for this provider: event names and the last reply. Choose Activity or Full transcript to record prompts, tool use and replies for new events.';

/** One external session; a finished transcript load (#242) starts the page over with its content. */
export function SessionDetail({ id }: { id: string }) {
  const { snapshot } = useWorkspace();
  const load = lastTranscriptLoad(snapshot.sessions.find((s) => s.id === id));
  return <SessionView key={load?.at ?? ''} id={id} />;
}

/** Header, captured timeline, and subagents (#237). */
function SessionView({ id }: { id: string }) {
  const { snapshot, now, auth, act, request } = useWorkspace();
  const router = useRouter();
  const session: Row | undefined = snapshot.sessions.find((s) => s.id === id);
  const live = !!session && sessionFresh(session, now);
  const { events, usage, hasEarlier, loaded, notFound, loadEarlier } = useSessionEvents(id, live);
  const end = useRef<HTMLDivElement>(null);

  if (notFound || (loaded && auth && !session))
    return (
      <div className="run-detail">
        <Empty
          title="Session not found"
          description={
            notFound
              ? 'It may have been removed.'
              : 'Only the 300 most recently seen sessions open here.'
          }
          action={
            <Link href="/sessions" className="text-sm text-accent">
              Back to External sessions
            </Link>
          }
        />
      </div>
    );
  if (!session || !loaded)
    return (
      <div className="empty-state">
        <Loader2 className="spin" />
      </div>
    );

  const parsed = captureLevelSchema.safeParse(
    snapshot.settings.runner?.localCapture?.[session.provider],
  );
  const level = parsed.success ? parsed.data : 'status';
  const children = snapshot.sessions.filter((s) => s.parentId === id && s.id !== id);
  const parent = session.parentId
    ? snapshot.sessions.find((s) => s.id === session.parentId)
    : undefined;

  return (
    <div className="run-detail">
      <SessionHeader
        session={session}
        status={sessionStatus(session, now)}
        level={level}
        usage={usage}
        onRemove={() => {
          if (
            !confirm(`Remove ${session.title} and its captured content? A new hook shows it again.`)
          )
            return;
          void act(async () => {
            await request(`/sessions/${encodeURIComponent(id)}`, undefined, 'DELETE');
            router.push('/sessions');
          }, 'Session removed');
        }}
      />
      {parent && (
        <p className="text-sm">
          Subagent of <Link href={sessionHref(parent.id)}>{parent.title}</Link>
        </p>
      )}
      {children.length > 0 && (
        <>
          <div className="run-section-title">SUBAGENTS</div>
          <ul className="session-children">
            {children.map((child) => (
              <li key={child.id}>
                <ProviderIcon name={child.provider} small />
                <Link href={sessionHref(child.id)}>{child.title}</Link>
                <StatusBadge status={sessionStatus(child, now)} />
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="run-section-title">TIMELINE</div>
      {level === 'status' && (
        <div className={events.length ? 'alert' : undefined}>
          {events.length ? (
            statusOnlyText
          ) : (
            <Empty
              icon={ScrollText}
              title="Only status is captured"
              description={statusOnlyText}
              action={
                <Link href="/sessions#local-monitoring" className="text-sm text-accent">
                  Open Local monitoring settings
                </Link>
              }
            />
          )}
        </div>
      )}
      {level !== 'status' && !events.length && (
        <p className="subtle">
          {level === 'full' && canLoadTranscript(session)
            ? 'Nothing from this session is stored yet. Load its transcript from this computer to read the whole conversation.'
            : 'No captured content yet. New events appear here as they arrive.'}
        </p>
      )}
      <div className="my-3 flex flex-wrap items-center gap-3">
        {level === 'full' && canLoadTranscript(session) && (
          <TranscriptLoad session={session} empty={!events.length} />
        )}
        {events.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => end.current?.scrollIntoView({ block: 'end' })}
          >
            Jump to latest
          </Button>
        )}
      </div>
      {hasEarlier && (
        <Button variant="outline" size="sm" className="mb-4" onClick={() => void loadEarlier()}>
          Load earlier messages
        </Button>
      )}
      {events.length > 0 && <SessionTimeline items={buildTimeline(events)} />}
      <div ref={end} />
    </div>
  );
}
