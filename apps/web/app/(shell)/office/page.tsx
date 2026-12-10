import { CommandBar } from '../../../components/shell/command-bar';
import { OfficeScreen } from '../../../components/office/office-screen';

export default function Page() {
  return (
    <div className="flex h-full flex-col">
      <h1 className="sr-only">Office</h1>
      <OfficeScreen />
      <CommandBar />
    </div>
  );
}
