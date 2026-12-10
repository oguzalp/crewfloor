import { TokensPanel } from './tokens-panel';
import { ComponentGallery } from './component-gallery';

export function ThemePanel({ theme }: { theme: 'light' | 'dark' }) {
  return (
    <div className="design-theme-panel" data-theme={theme}>
      <h2>{theme === 'dark' ? 'Dark' : 'Light'} theme</h2>
      <TokensPanel />
      <ComponentGallery idPrefix={theme} />
    </div>
  );
}
