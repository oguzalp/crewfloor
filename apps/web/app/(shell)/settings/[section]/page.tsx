import { notFound } from 'next/navigation';
import { SettingsScreen } from '../../../../components/settings/settings-screen';
import { settingsSection } from '../../../../components/settings/settings-sections';

// Typed by hand: Next's global PageProps exists only after `next dev` or `next build` has generated .next/types.
export default async function Page({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  if (!settingsSection(section)) notFound();
  return <SettingsScreen section={section} />;
}
