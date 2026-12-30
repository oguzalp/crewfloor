import { notFound, redirect } from 'next/navigation';
import { SettingsScreen } from '../../../../components/settings/settings-screen';
import {
  EXTENSION_PREFIX,
  settingsSection,
} from '../../../../components/settings/settings-sections';

// Typed by hand: Next's global PageProps exists only after `next dev` or `next build` has generated .next/types.
export default async function Page({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  // The price book moved into Models (#204).
  if (section === 'prices') redirect('/settings/models');
  // Only client code can read the extensions, so the screen itself checks their pages (#17).
  if (!section.startsWith(EXTENSION_PREFIX) && !settingsSection(section)) notFound();
  return <SettingsScreen section={section} />;
}
