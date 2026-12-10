import { redirect } from 'next/navigation';
import { settingsSections } from '../../../components/settings/settings-sections';

export default function Page() {
  redirect(`/settings/${settingsSections[0].id}`);
}
