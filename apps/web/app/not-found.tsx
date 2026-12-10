import Link from 'next/link';

/** Unknown URL: say so and offer the Office instead of the framework's bare 404. */
export default function NotFound() {
  return (
    <div className="flex h-screen flex-col items-center justify-center gap-3 bg-bg text-text">
      <h1 className="text-xl font-medium">Page not found</h1>
      <p className="subtle text-sm">This address does not exist in Crewfloor.</p>
      <Link className="text-accent hover:underline" href="/office">
        Go to the Office
      </Link>
    </div>
  );
}
