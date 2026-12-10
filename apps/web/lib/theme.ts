/**
 * Theme preference (#189). The stored choice wins over the system scheme.
 * `am-theme` is the key used before the Crewfloor rename; it is read once and
 * moved to `crewfloor-theme`.
 */
export const THEME_KEY = 'crewfloor-theme';
export const LEGACY_THEME_KEY = 'am-theme';
export type Theme = 'light' | 'dark';

/**
 * Runs in <head> before the first paint so a stored light theme never flashes
 * dark. Kept dependency-free and self-contained: it is inlined as a string.
 * Storage can throw (blocked site data); the system scheme is the fallback.
 */
export const themeBootScript = `(function(){try{var k='${THEME_KEY}',o='${LEGACY_THEME_KEY}',t=localStorage.getItem(k);if(!t){t=localStorage.getItem(o);if(t){localStorage.setItem(k,t);localStorage.removeItem(o);}}if(t!=='light'&&t!=='dark')t=matchMedia('(prefers-color-scheme: light)').matches?'light':'dark';document.documentElement.dataset.theme=t;}catch(e){document.documentElement.dataset.theme=matchMedia('(prefers-color-scheme: light)').matches?'light':'dark';}})();`;

export function storeTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Storage blocked: the choice still applies for this page view.
  }
}
