/** Dark or light: the person's choice (kept in the browser), else what the system asks for. */
export type Theme = 'dark' | 'light';

export const THEME_KEY = 'mml-editor-theme';

export function initialTheme(): Theme {
  const kept = globalThis.localStorage?.getItem(THEME_KEY);
  if (kept === 'dark' || kept === 'light') return kept;
  return globalThis.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset['theme'] = theme;
  globalThis.localStorage?.setItem(THEME_KEY, theme);
}
