import type { McpAppId } from '@crewfloor/shared';
// From gilbarbara/logos (CC0). The marks belong to their owners and only name the app.
import gmail from './logos/gmail.svg';
import googleCalendar from './logos/google-calendar.svg';
import googleDrive from './logos/google-drive.svg';
import monday from './logos/monday.svg';
import salesforce from './logos/salesforce.svg';
import slack from './logos/slack.svg';

const LOGOS: Record<McpAppId, { src: string }> = {
  gmail,
  'google-drive': googleDrive,
  'google-calendar': googleCalendar,
  salesforce,
  slack,
  monday,
};

/** Decorative: the app's name always stands next to it. */
export function AppLogo({ app }: { app: McpAppId }) {
  return (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-card border border-line bg-panel-2">
      {/* eslint-disable-next-line @next/next/no-img-element -- a small static SVG */}
      <img src={LOGOS[app].src} alt="" className="size-5 object-contain" />
    </span>
  );
}
