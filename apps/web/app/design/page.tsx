import { notFound } from 'next/navigation';
import { ThemePanel } from './theme-panel';

// Dev-only reference: every token and themed component, side by side in both
// themes. Not part of the shipped product surface.
export default function DesignPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return (
    <main className="design-page">
      <h1>Design tokens</h1>
      <p>Every token and themed component from docs/DESIGN.md, in both themes.</p>
      <div className="design-theme-columns">
        <ThemePanel theme="dark" />
        <ThemePanel theme="light" />
      </div>
    </main>
  );
}
