import type { Metadata } from 'next';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import { themeBootScript } from '../lib/theme';
import './globals.css';
const title = 'Crewfloor · Your local agent office';
const description = 'A local workspace for your AI agents, tasks, skills, and scheduled work.';

export const metadata: Metadata = {
  title,
  description,
  openGraph: { title, description, siteName: 'Crewfloor', type: 'website' },
};
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Applies the stored theme before the first paint (no dark flash). */}
        <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
      </head>
      <body className={`${GeistSans.variable} ${GeistMono.variable}`}>{children}</body>
    </html>
  );
}
